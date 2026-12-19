import type { OwnerContext } from './auth.server';
import { assertAssistantOwner, assertPlatformOwner, resolveAssistantContext } from './auth.server';
import { decryptApiKey } from './crypto.server';
import { z } from 'zod';
export const DEFAULT_MODEL = 'gemini-3.1-flash-lite';
export async function assistantConfig(context: OwnerContext, encryptionSecret: string | undefined) {
  const scoped = await resolveAssistantContext(context);
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  if (scoped.scope === 'platform') {
    await assertPlatformOwner(scoped);
    const r = await (supabaseAdmin as any).from('platform_assistant_settings').select('model,encrypted_api_key').eq('owner_id',scoped.userId).maybeSingle();
    if (r.error) throw new Error('تعذر قراءة إعدادات مساعد المنصة');
    let apiKey = '';
    if (r.data?.encrypted_api_key) { if (!encryptionSecret) throw new Error('إعداد حماية المفتاح غير متاح'); apiKey = await decryptApiKey(r.data.encrypted_api_key,encryptionSecret); }
    return { apiKey, model:r.data?.model || DEFAULT_MODEL };
  }
  await assertAssistantOwner(scoped);
  const tenant = await context.supabase.rpc('current_tenant_id');
  if (tenant.error || !tenant.data) throw new Error('تعذر تحديد النشاط الحالي');
  const [keyResult, preferenceResult] = await Promise.all([
    (supabaseAdmin as any).from('account_assistant_settings').select('encrypted_api_key').eq('owner_id',scoped.userId).maybeSingle(),
    (supabaseAdmin as any).from('tenant_assistant_preferences').select('model').eq('owner_id',scoped.userId).eq('tenant_id',tenant.data).maybeSingle(),
  ]);
  if (keyResult.error || preferenceResult.error) throw new Error('تعذر قراءة إعدادات المساعد');
  let apiKey = '';
  if (keyResult.data?.encrypted_api_key) { if (!encryptionSecret) throw new Error('إعداد حماية المفتاح غير متاح'); apiKey = await decryptApiKey(keyResult.data.encrypted_api_key,encryptionSecret); }
  return { apiKey, model:preferenceResult.data?.model || DEFAULT_MODEL };
}
export async function geminiModels(apiKey: string) {
  if (!apiKey) return [];
  const models: {id:string;name:string}[]=[]; let next='';
  do {
    const res=await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`,{headers:{'x-goog-api-key':apiKey}});
    if(!res.ok) throw new Error(res.status===400||res.status===401||res.status===403?'مفتاح Gemini غير صالح أو لا يملك صلاحية الاستخدام':`تعذر قراءة موديلات Gemini (${res.status})`);
    const parsed=z.object({models:z.array(z.object({name:z.string(),displayName:z.string().optional(),supportedGenerationMethods:z.array(z.string()).optional()})).default([]),nextPageToken:z.string().optional()}).parse(await res.json());
    for(const m of parsed.models) if(m.name.startsWith('models/gemini-') && m.supportedGenerationMethods?.includes('generateContent') && !/image|tts|transcribe|robotics|computer-use/.test(m.name)) models.push({id:m.name.replace('models/',''),name:m.displayName||m.name});
    next=parsed.nextPageToken||'';
  } while(next);
  return models;
}
