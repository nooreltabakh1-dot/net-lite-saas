import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
export const getAssistantSettings = createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async ({context})=>{
  const { assistantConfig, geminiModels }=await import('./config.server');
  const { resolveAssistantContext }=await import('./auth.server');
  await resolveAssistantContext(context);
  const config=await assistantConfig(context,process.env['ASSISTANT_KEY_ENCRYPTION_SECRET']);
  let models: {id:string;name:string}[]=[];let error='';try{models=await geminiModels(config.apiKey);}catch(e){error=e instanceof Error?e.message:'تعذر الاتصال بـ Gemini';}
  return { hasKey:!!config.apiKey,model:config.model,models,error };
});
export const saveAssistantSettings = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((input:{model:string;apiKey?:string})=>z.object({model:z.string().regex(/^gemini-[a-zA-Z0-9._-]+$/),apiKey:z.string().trim().min(20).max(500).optional()}).parse(input)).handler(async({data,context})=>{
  const { assistantConfig,geminiModels }=await import('./config.server');
  const { resolveAssistantContext, assertPlatformOwner }=await import('./auth.server');
  const scoped=await resolveAssistantContext(context);
  const secret=process.env['ASSISTANT_KEY_ENCRYPTION_SECRET'];
  if(data.apiKey&&!secret)throw new Error('إعداد حماية مفاتيح الذكاء الاصطناعي غير مكتمل على الخادم؛ يرجى التواصل مع إدارة المنصة.');
  const config=await assistantConfig(context,secret);
  const apiKey=data.apiKey||config.apiKey;
  const models=await geminiModels(apiKey);if(!models.some(m=>m.id===data.model)) throw new Error('الموديل غير متاح لهذا المفتاح');
  const { encryptApiKey }=await import('./crypto.server');
  const { supabaseAdmin }=await import('@/integrations/supabase/client.server');
  const encrypted = data.apiKey&&secret ? await encryptApiKey(data.apiKey,secret) : undefined;
  if (scoped.scope === 'platform') {
    await assertPlatformOwner(scoped);
    const values={owner_id:scoped.userId,model:data.model,updated_at:new Date().toISOString(),...(encrypted?{encrypted_api_key:encrypted}:{})};
    const saved=await (supabaseAdmin as any).from('platform_assistant_settings').upsert(values,{onConflict:'owner_id'});
    if(saved.error){console.error('[Platform assistant settings] save failed',{code:saved.error.code,message:saved.error.message});throw new Error('تعذر حفظ إعدادات مساعد المنصة');}
    return {ok:true};
  }
  const tenant=await context.supabase.rpc('current_tenant_id');
  if(tenant.error||!tenant.data)throw new Error('تعذر تحديد النشاط الحالي');
  if(encrypted){
    const credentialSave=await (supabaseAdmin as any).from('account_assistant_settings').upsert(
      {owner_id:scoped.userId,encrypted_api_key:encrypted,updated_at:new Date().toISOString()},
      {onConflict:'owner_id'}
    );
    if(credentialSave.error){console.error('[Account assistant key] save failed',{code:credentialSave.error.code,message:credentialSave.error.message});throw new Error('تعذر حفظ مفتاح المساعد');}
  }
  const preferenceSave=await (supabaseAdmin as any).from('tenant_assistant_preferences').upsert(
    {tenant_id:tenant.data,owner_id:scoped.userId,model:data.model,updated_at:new Date().toISOString()},
    {onConflict:'tenant_id,owner_id'}
  );
  if(preferenceSave.error){console.error('[Tenant assistant preferences] save failed',{code:preferenceSave.error.code,message:preferenceSave.error.message});throw new Error('تعذر حفظ إعدادات المساعد لهذا النشاط');}
  return {ok:true};
});
