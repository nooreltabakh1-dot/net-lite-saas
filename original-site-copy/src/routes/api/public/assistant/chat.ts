import { createFileRoute } from '@tanstack/react-router';
import { chatInputSchema } from '@/lib/assistant/contracts';

export const Route=createFileRoute('/api/public/assistant/chat')({server:{handlers:{POST:async({request})=>{
  const url=process.env['SUPABASE_URL'];
  const key=process.env['SUPABASE_PUBLISHABLE_KEY'];
  if(!url||!key)return Response.json({error:'إعدادات الاتصال غير جاهزة'},{status:503});

  // Authenticate and resolve the user's scope before charging the rate limit.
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

  // Durable server-side limit: 60 messages per user per rolling 10-minute window.
  // This is deliberately before reading/parsing the potentially large body.
  try{
    const {consumeAssistantChatRateLimit}=await import('@/lib/assistant/rate-limit.server');
    const allowed=await consumeAssistantChatRateLimit(context.userId);
    if(!allowed)return Response.json({error:'وصلت للحد المسموح من رسائل المساعد (60 رسالة كل 10 دقائق). حاول بعد شوية.'},{status:429,headers:{'Retry-After':'600','Cache-Control':'no-store'}});
  }catch(error){
    console.error('[Assistant rate limit] unavailable',error instanceof Error?error.message:'unknown');
    return Response.json({error:'خدمة المساعد غير متاحة مؤقتًا؛ حاول مرة أخرى بعد قليل.'},{status:503});
  }

  const length=Number(request.headers.get('content-length')||0);
  if(length>4*1024*1024)return Response.json({error:'هذه المحادثة طويلة جدًا؛ ابدأ محادثة جديدة مع بقاء السابقة محفوظة'},{status:413});

  let input:ReturnType<typeof chatInputSchema.parse>;
  try{
    const raw=await request.text();
    if(new TextEncoder().encode(raw).byteLength>4*1024*1024)return Response.json({error:'هذه المحادثة طويلة جدًا؛ ابدأ محادثة جديدة'},{status:413});
    const parsed=chatInputSchema.safeParse(JSON.parse(raw));
    if(!parsed.success)return Response.json({error:'بيانات المحادثة غير مكتملة أو غير صالحة؛ حدّث الصفحة وحاول مرة أخرى'},{status:400});
    input=parsed.data;
  }catch{
    return Response.json({error:'تعذر قراءة بيانات المحادثة؛ حدّث الصفحة وحاول مرة أخرى'},{status:400});
  }

  const encryption=process.env['ASSISTANT_KEY_ENCRYPTION_SECRET'];
  const encoder=new TextEncoder();
  const stream=new ReadableStream<Uint8Array>({async start(controller){
    const emit=(event:import('@/lib/assistant/contracts').ChatEvent)=>controller.enqueue(encoder.encode(`${JSON.stringify(event)}\\n`));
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
