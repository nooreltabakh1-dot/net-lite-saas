import { createFileRoute } from '@tanstack/react-router';
import { supabase } from '@/integrations/supabase/client';
import { ensureThread } from '@/lib/assistant/storage';
import { AssistantChat } from '@/components/assistant/chat';
export const Route=createFileRoute('/_authenticated/assistant/$threadId')({loader:async({params})=>{if(!/^[0-9a-f-]{36}$/i.test(params.threadId))throw new Error('رابط المحادثة غير صحيح');const r=await supabase.auth.getUser();if(!r.data.user)throw new Error('يرجى تسجيل الدخول');return {...ensureThread(r.data.user.id,params.threadId),ownerId:r.data.user.id};},head:()=>({meta:[{title:'محادثة المساعد الذكي | NET LITE'},{name:'description',content:'تحدث مع مساعد NET LITE عن بيانات نشاطك وإدارة العمليات.'},{property:'og:title',content:'محادثة المساعد الذكي | NET LITE'},{property:'og:description',content:'تحدث مع مساعد NET LITE عن بيانات نشاطك وإدارة العمليات.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),component:ThreadPage});
function ThreadPage(){const data=Route.useLoaderData();return <AssistantChat key={data.thread.id} initial={data.thread} ownerId={data.ownerId}/>;}
