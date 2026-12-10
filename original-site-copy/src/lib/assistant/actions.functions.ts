import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
export const confirmAssistantAction=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((input:{id:string;approve:boolean})=>z.object({id:z.string().uuid(),approve:z.boolean()}).parse(input)).handler(async({data,context})=>{
  const {assertAssistantOwner}=await import('./auth.server');await assertAssistantOwner(context);
  const r=await context.supabase.rpc('assistant_execute_action',{p_id:data.id,p_approve:data.approve});if(r.error)throw new Error(r.error.message);return r.data;
});
export const assistantActivity=createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
  const {resolveAssistantContext,assertPlatformOwner,assertAssistantOwner}=await import('./auth.server');
  const scoped=await resolveAssistantContext(context);
  if(scoped.scope==='platform'){
    await assertPlatformOwner(scoped);
    const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
    const r=await (supabaseAdmin as any).from('platform_assistant_logs').select('id,tool_name,summary,state,created_at').eq('owner_id',scoped.userId).order('created_at',{ascending:false}).limit(100);
    if(r.error)throw new Error('تعذر قراءة سجل مساعد المنصة');
    return (r.data||[]).map((row:any)=>({id:row.id,kind:row.tool_name,preview:{title:row.tool_name,detail:row.summary},state:row.state,result:null,error:null,created_at:row.created_at}));
  }
  await assertAssistantOwner(scoped);
  const r=await scoped.supabase.from('assistant_actions').select('id,kind,preview,state,result,error,created_at').eq('owner_id',scoped.userId).order('created_at',{ascending:false}).limit(100);
  if(r.error)throw new Error('تعذر قراءة النشاط');return r.data;
});
export const sendAssistantBatch=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((input:{id:string})=>z.object({id:z.string().uuid()}).parse(input)).handler(async({data,context})=>{
  const {assertAssistantOwner}=await import('./auth.server');await assertAssistantOwner(context);
  const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
  const action=await context.supabase.from('assistant_actions').select('id,kind,state').eq('id',data.id).eq('owner_id',context.userId).single();if(action.error||action.data.kind!=='send_whatsapp')throw new Error('طلب الإرسال غير موجود');
  const key=process.env['OMDAA_API_KEY'];const session=process.env['OMDAA_SESSION_ID'];
  if(!key||!session)throw new Error('بيانات اتصال Omdaa غير جاهزة؛ لم يتم إرسال أي رسالة');
  if(!['confirmed','running','completed'].includes(action.data.state))throw new Error('يلزم تأكيد صريح قبل الإرسال');
  if(action.data.state!=='completed'){
    const state=await supabaseAdmin.from('assistant_actions').update({state:'running'}).eq('id',data.id).in('state',['confirmed','running']);if(state.error)throw new Error('تعذر بدء الإرسال');
    const pending=await context.supabase.from('assistant_recipients').select('*').eq('action_id',data.id).eq('state','pending').order('id').limit(5);if(pending.error)throw new Error('تعذر قراءة المستلمين');
    const {sendOmdaa}=await import('../whatsapp.server');
    for(const row of pending.data){
      const claim=await supabaseAdmin.from('assistant_recipients').update({state:'sending'}).eq('id',row.id).eq('state','pending').select('id').maybeSingle();if(claim.error)throw new Error('تعذر حجز محاولة الإرسال');if(!claim.data)continue;
      const current=await context.supabase.from('customers').select('whatsapp_number').eq('id',row.customer_id).maybeSingle();const {normalizeEgyptPhone}=await import('../rules');
      if(current.error||!current.data||normalizeEgyptPhone(current.data.whatsapp_number)!==row.phone){const failed=await supabaseAdmin.from('assistant_recipients').update({state:'failed',error:'تغير رقم واتساب العميل بعد التأكيد؛ لم يتم الإرسال'}).eq('id',row.id);if(failed.error)throw new Error('تعذر حفظ نتيجة الإرسال');continue;}
      const r=await sendOmdaa({to:row.phone,text:row.body,kind:row.kind==='booking'?'booking':row.kind==='payment_request'?'payment_request':'custom',customerId:row.customer_id,invoiceIds:row.invoice_ids},context,{key,session});
      const logged=await context.supabase.from('whatsapp_messages').select('provider_message_id').eq('customer_id',row.customer_id).eq('body',row.body).order('created_at',{ascending:false}).limit(1).maybeSingle();
      const saved=await supabaseAdmin.from('assistant_recipients').update({state:r.ok?'accepted':('uncertain' in r&&r.uncertain)?'unknown':'failed',error:r.error||null,provider_message_id:logged.data?.provider_message_id||null,sent_at:r.ok?new Date().toISOString():null}).eq('id',row.id);if(saved.error)throw new Error('تعذر حفظ نتيجة الإرسال؛ لا تعِد المحاولة حتى مراجعة السجل');
    }
  }
  const states=['pending','sending','accepted','failed','unknown'] as const;const counts:Record<string,number>={};
  for(const state of states){const r=await context.supabase.from('assistant_recipients').select('id',{count:'exact',head:true}).eq('action_id',data.id).eq('state',state);if(r.error)throw new Error('تعذر قراءة تقرير الإرسال');counts[state]=r.count||0;}
  const done=counts['pending']===0;const result={accepted:counts['accepted']||0,failed:counts['failed']||0,unknown:(counts['unknown']||0)+(counts['sending']||0),pending:counts['pending']||0,done};
  const saved=await supabaseAdmin.from('assistant_actions').update({state:done?'completed':'running',result}).eq('id',data.id);if(saved.error)throw new Error('تعذر حفظ تقرير الإرسال');return result;
});
