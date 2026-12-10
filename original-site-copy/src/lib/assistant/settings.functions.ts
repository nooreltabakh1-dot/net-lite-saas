import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
export const getAssistantSettings = createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async ({context})=>{
  const { assistantConfig, geminiModels }=await import('./config.server');\n  const { resolveAssistantContext }=await import('./auth.server');\n  const scoped=await resolveAssistantContext(context);
  const config=await assistantConfig(context,process.env['ASSISTANT_KEY_ENCRYPTION_SECRET']);
  let models: {id:string;name:string}[]=[];let error='';try{models=await geminiModels(config.apiKey);}catch(e){error=e instanceof Error?e.message:'تعذر الاتصال بـ Gemini';}
  return { hasKey:!!config.apiKey,model:config.model,models,error };
});
export const saveAssistantSettings = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((input:{model:string;apiKey?:string})=>z.object({model:z.string().regex(/^gemini-[a-zA-Z0-9._-]+$/),apiKey:z.string().trim().min(20).max(500).optional()}).parse(input)).handler(async({data,context})=>{
  const { assistantConfig,geminiModels }=await import('./config.server');\n  const { resolveAssistantContext }=await import('./auth.server');\n  const scoped=await resolveAssistantContext(context);
  const secret=process.env['ASSISTANT_KEY_ENCRYPTION_SECRET'];
  if(data.apiKey&&!secret)throw new Error('إعداد حماية مفاتيح الذكاء الاصطناعي غير مكتمل على الخادم؛ يرجى التواصل مع إدارة المنصة.');
  const config=await assistantConfig(context,secret);
  const apiKey=data.apiKey||config.apiKey;
  const models=await geminiModels(apiKey);if(!models.some(m=>m.id===data.model)) throw new Error('الموديل غير متاح لهذا المفتاح');
  const { encryptApiKey }=await import('./crypto.server');
  if (scoped.scope === 'platform') {
    const { assertPlatformOwner } = await import('./auth.server');
    await assertPlatformOwner(scoped);
    const { supabaseAdmin }=await import('@/integrations/supabase/client.server');
    const values={owner_id:scoped.userId,model:data.model,updated_at:new Date().toISOString(),...(data.apiKey&&secret?{encrypted_api_key:await encryptApiKey(data.apiKey,secret)}:{})};
    const saved=await (supabaseAdmin as any).from('platform_assistant_settings').upsert(values,{onConflict:'owner_id'});
    if(saved.error){console.error('[Platform assistant settings] save failed',{code:saved.error.code,message:saved.error.message});throw new Error('تعذر حفظ إعدادات مساعد المنصة');}
    return {ok:true};
  }
  const tenant=await scoped.supabase.rpc('current_tenant_id');
  if(tenant.error||!tenant.data) throw new Error('تعذر تحديد مساحة النشاط الحالية');
  const { supabaseAdmin }=await import('@/integrations/supabase/client.server');
  const values={owner_id:scoped.userId,tenant_id:tenant.data,model:data.model,updated_at:new Date().toISOString(),...(data.apiKey&&secret?{encrypted_api_key:await encryptApiKey(data.apiKey,secret)}:{})};
  const r=await supabaseAdmin.from('assistant_settings').upsert(values);if(r.error){console.error('[Assistant settings] Supabase upsert failed',{code:r.error.code,message:r.error.message,details:r.error.details,hint:r.error.hint});throw new Error('تعذر حفظ إعدادات المساعد');}
  return {ok:true};
});
