import { createFileRoute } from '@tanstack/react-router';
import { chatInputSchema } from '@/lib/assistant/contracts';

export const Route=createFileRoute('/api/public/assistant/chat')({server:{handlers:{POST:async({request})=>{
  const url=process.env['SUPABASE_URL'];
  const key=process.env['SUPABASE_PUBLISHABLE_KEY'];
  if(!url||!key)return Response.json({error:'إعدادات الاتصال غير جاهزة'},{status:503});

  // Keep authentication/authorization failures separate from malformed chat payloads.
  const {authenticateAssistant}=await import('@/lib/assistant/auth.server');
  let context:import('@/lib/assistant/auth.server').OwnerContext;
  try{
    context=await authenticateAssistant(request,url,key);
  }catch(error){
    const message=error instanceof Error?error.message:'';
    if(message.includes('غير مسموح'))return Response.json({error:'ليس لديك صلاحية لاستخدام مساعد المنصة أو النشاط'},{status:403});
    if(message.includes('تعذر التحقق'))return Response.json({error:'تعذر التحقق من الصلاحيات حاليًا؛ حاول مرة أخرى'},{status:503});
    return Response.json({error:'انتهت جلسة الدخول أو لم تعد صالحة؛ سجّل الدخول مرة أخرى'},{status:401});
  }

  try{
    const {consumeAssistantChatRateLimit}=await import('@/lib/assistant/rate-limit.server');
    const allowed=await consumeAssistantChatRateLimit(context.userId);
    if(!allowed)return Response.json(
      {error:'وصلت للحد المؤقت لاستخدام المساعد. حاول مرة أخرى بعد 10 دقائق.'},
      {status:429,headers:{'Retry-After':'600'}},
    );
  }catch(error){
    console.error('[Assistant rate limit] unavailable',error);
    return Response.json({error:'تعذر التحقق من حد استخدام المساعد حاليًا؛ حاول مرة أخرى.'},{status:503});
  }

  const MAX_CHAT_BODY_BYTES=256*1024;
  const length=Number(request.headers.get('content-length')||0);
  if(length>MAX_CHAT_BODY_BYTES)return Response.json({error:'هذه المحادثة طويلة جدًا؛ ابدأ محادثة جديدة مع بقاء السابقة محفوظة'},{status:413});

  let input:ReturnType<typeof chatInputSchema.parse>;
  try{
    // Bound streamed bodies as well as Content-Length; chunked requests must
    // not be fully buffered before the 256 KiB limit is enforced.
    const reader=request.body?.getReader();
    if(!reader)return Response.json({error:'بيانات المحادثة غير مكتملة أو غير صالحة'},{status:400});
    const chunks:Uint8Array[]=[];
    let totalBytes=0;
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      totalBytes+=value.byteLength;
      if(totalBytes>MAX_CHAT_BODY_BYTES){
        await reader.cancel();
        return Response.json({error:'هذه المحادثة طويلة جدًا؛ ابدأ محادثة جديدة'},{status:413});
      }
      chunks.push(value);
    }
    const bytes=new Uint8Array(totalBytes);
    let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    const raw=new TextDecoder().decode(bytes);
    const parsed=chatInputSchema.safeParse(JSON.parse(raw));
    if(!parsed.success)return Response.json({error:'بيانات المحادثة غير مكتملة أو غير صالحة؛ حدّث الصفحة وحاول مرة أخرى'},{status:400});
    const contentsBytes=new TextEncoder().encode(JSON.stringify(parsed.data.contents)).byteLength;
    const maxContentsBytes=context.scope==='platform'?256*1024:60*1024;
    if(contentsBytes>maxContentsBytes)return Response.json(
      {error:'سجل المحادثة تجاوز الحجم المسموح؛ ابدأ محادثة جديدة مع بقاء المحادثات السابقة محفوظة'},
      {status:413},
    );
    input=parsed.data;
  }catch{
    return Response.json({error:'تعذر قراءة بيانات المحادثة؛ حدّث الصفحة وحاول مرة أخرى'},{status:400});
  }

  const encryption=process.env['ASSISTANT_KEY_ENCRYPTION_SECRET'];
  const encoder=new TextEncoder();
  const stream=new ReadableStream<Uint8Array>({async start(controller){
    const emit=(event:import('@/lib/assistant/contracts').ChatEvent)=>controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    try{
      const {runGemini}=await import('@/lib/assistant/gemini.server');
      await runGemini(context,input.threadId,input.contents,{encryption},emit,request.signal);
    }catch(error){
      emit({type:'error',message:error instanceof Error?error.message:'تعذر إكمال المحادثة'});
    }finally{
      controller.close();
    }
  }});
  return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}}}});
