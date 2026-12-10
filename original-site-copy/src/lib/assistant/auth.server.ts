import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
export type OwnerContext = { supabase: SupabaseClient<Database>; userId: string };
export async function assertAssistantOwner(context: OwnerContext) { const r = await context.supabase.rpc('is_tenant_admin'); if (r.error || !r.data) throw new Error('غير مسموح: المساعد متاح لمدير النشاط فقط'); }
export async function authenticateAssistant(request: Request, url: string, key: string): Promise<OwnerContext> {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) throw new Error('يرجى تسجيل الدخول');
  const sb = createClient<Database>(url,key,{ auth:{persistSession:false,autoRefreshToken:false}, global:{headers:{Authorization:auth},fetch:(input,init)=>{const h=new Headers(init?.headers);h.set('apikey',key);return fetch(input,{...init,headers:h});}} });
  const r=await sb.auth.getUser(auth.slice(7)); if(r.error || !r.data.user) throw new Error('انتهت جلسة الدخول');
  const context={supabase:sb,userId:r.data.user.id}; await assertAssistantOwner(context); return context;
}
