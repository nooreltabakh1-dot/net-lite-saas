import { createFileRoute } from '@tanstack/react-router';
import { chatInputSchema } from '@/lib/assistant/contracts';
export const Route=createFileRoute('/api/public/assistant/chat')({server:{handlers:{POST:async({request})=>{
  try{
    const url=process.env['SUPABASE_URL'];const key=process.env['SUPABASE_PUBLISHABLE_KEY'];if(!url||!key)return Response.json({error:'إعدادات الاتصال غير جاهزة'},{status:503});
    const {authenticateAssistant}=await import('@/lib/assistant/auth.server');const context=await authenticateAssistant(request,url,key);
    const length=Number(request.headers.get('content-length')||0);if(length>4*1024*1024)return Response.json({error:'هذه المحادثة طويلة جدًا؛ ابدأ محادثة جديدة مع بقاء السابقة محفوظة'},{status:413});
    const raw=await request.text();if(raw.length>4*1024*1024)return Response.json({error:'هذه المحادثة طويلة جدًا؛ ابدأ محادثة جديدة'},{status:413});const input=chatInputSchema.parse(JSON.parse(raw));
    const rootKey=process.env['GOOGLE_API_KEY'];const encryption=process.env['ASSISTANT_KEY_ENCRYPTION_SECRET'];
    const encoder=new TextEncoder();const stream=new ReadableStream<Uint8Array>({async start(controller){
      const emit=(event:import('@/lib/assistant/contracts').ChatEvent)=>controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      try{const {runGemini}=await import('@/lib/assistant/gemini.server');await runGemini(context,input.threadId,input.contents,{rootKey,encryption},emit,request.signal);}catch(e){emit({type:'error',message:e instanceof Error?e.message:'تعذر إكمال المحادثة'});}finally{controller.close();}
    }});
    return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  }catch{return Response.json({error:'تعذر فتح المحادثة؛ تحقق من تسجيل الدخول وصلاحيات المدير'},{status:401});}
}}}});
