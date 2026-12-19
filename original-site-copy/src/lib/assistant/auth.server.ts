import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
export type AssistantScope = 'platform' | 'tenant';
export type OwnerContext = { supabase: SupabaseClient<Database>; userId: string; scope?: AssistantScope };
export async function resolveAssistantContext(context:OwnerContext):Promise<OwnerContext>{
  const owner=await context.supabase.rpc('is_owner');
  if(owner.error)throw new Error('تعذر التحقق من صلاحيات الحساب');
  let scope: AssistantScope;
  if(owner.data) {
    scope='platform';
  } else {
    const tenant=await context.supabase.rpc('is_tenant_admin');
    if(tenant.error||!tenant.data)throw new Error('غير مسموح: المساعد متاح لمالك المنصة أو مدير النشاط فقط');
    scope='tenant';
  }

  const maintenance=await (context.supabase as any).rpc('is_platform_maintenance_allowed');
  if(maintenance.error) {
    const missingRpc=maintenance.error.code==='PGRST202'||maintenance.error.code==='42883';
    if(!missingRpc)throw new Error('تعذر التحقق من حالة صيانة المنصة');
  } else if(maintenance.data!==true) {
    throw new Error('الموقع تحت التحديث. حاول مرة أخرى لاحقًا');
  }
  return {...context,scope};
}
export async function assertAssistantOwner(context: OwnerContext) {
  const owner=await context.supabase.rpc('is_owner');
  if(owner.error||owner.data)throw new Error('هذه العملية متاحة لمساعد النشاط فقط');
  const r = await context.supabase.rpc('is_tenant_admin');
  if (r.error || !r.data) throw new Error('غير مسموح: المساعد متاح لمدير النشاط فقط');
}
export async function assertPlatformOwner(context: OwnerContext) {
  if (context.scope === 'tenant') throw new Error('غير مسموح: هذه الوظيفة لمالك المنصة فقط');
  const r = await context.supabase.rpc('is_owner');
  if (r.error || !r.data) throw new Error('غير مسموح: هذه الوظيفة لمالك المنصة فقط');
}
export async function authenticateAssistant(request: Request, url: string, key: string): Promise<OwnerContext> {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) throw new Error('يرجى تسجيل الدخول');
  const sb = createClient<Database>(url,key,{ auth:{persistSession:false,autoRefreshToken:false}, global:{headers:{Authorization:auth},fetch:(input,init)=>{const h=new Headers(init?.headers);h.set('apikey',key);return fetch(input,{...init,headers:h});}} });
  const r=await sb.auth.getUser(auth.slice(7)); if(r.error || !r.data.user) throw new Error('انتهت جلسة الدخول');
  return resolveAssistantContext({supabase:sb,userId:r.data.user.id});
}
