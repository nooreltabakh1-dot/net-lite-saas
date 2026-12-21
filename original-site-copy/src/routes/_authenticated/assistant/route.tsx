import { createFileRoute, Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Plus, KeyRound, History, MessageCircle, Trash2, PanelRightOpen, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { loadThreads, loadTenantThreads, saveThreads, saveTenantThread, deleteTenantThread, createThread, markTenantServerThreadsSeen } from '@/lib/assistant/storage';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ConfirmDialog } from '@/components/app/confirm';

const LAST_NON_ASSISTANT_PATH_KEY = 'nl-last-non-assistant-path-v1';

export const Route=createFileRoute('/_authenticated/assistant')({loader:async()=>{const [r,owner]=await Promise.all([supabase.auth.getUser(),supabase.rpc('is_owner')]);if(!r.data.user)throw new Error('يرجى تسجيل الدخول');if(owner.error)throw new Error('تعذر التحقق من صلاحيات الحساب');const scope=owner.data?'platform':'tenant';const tenant=scope==='tenant'?await supabase.rpc('current_tenant_id'):null;if(scope==='tenant'&&(tenant?.error||!tenant?.data))throw new Error('تعذر تحديد مساحة النشاط');const storageId=r.data.user.id+':'+(scope==='platform'?'platform':'tenant:'+tenant!.data);const threads=scope==='platform'?loadThreads(storageId):await loadTenantThreads(storageId);return {ownerId:storageId,scope,threads};},staleTime:30_000,head:()=>({meta:[{title:'المساعد الذكي | NET LITE'},{name:'description',content:'مساعد NET LITE لإدارة العملاء والفواتير والرسائل بإذن المدير.'},{property:'og:title',content:'المساعد الذكي | NET LITE'},{property:'og:description',content:'مساعد NET LITE لإدارة العملاء والفواتير والرسائل بإذن المدير.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),component:AssistantLayout});
function AssistantLayout(){const data=Route.useLoaderData();const [threads,setThreads]=useState(data.threads);const [open,setOpen]=useState(false);const [remove,setRemove]=useState<string|null>(null);const [pillVisible,setPillVisible]=useState(true);const [isLargeScreen,setIsLargeScreen]=useState(false);const navigate=useNavigate();const path=useRouterState({select:s=>s.location.pathname});
  useEffect(()=>{
    const scrollRoot=document.querySelector<HTMLElement>('[data-assistant-scroll]');
    const largeScreen=window.matchMedia('(min-width: 1024px)');
    let lastElementScrollTop=scrollRoot?.scrollTop ?? 0;
    let lastWindowScrollTop=window.scrollY;
    let stopTimer:ReturnType<typeof window.setTimeout>|undefined;
    const syncBreakpoint=()=>{
      const large=largeScreen.matches;
      setIsLargeScreen(large);
      if(large)setPillVisible(true);
    };
    const handleScroll=(nextScrollTop:number,source:'element'|'window')=>{
      if(largeScreen.matches)return;
      const previousScrollTop=source==='element'?lastElementScrollTop:lastWindowScrollTop;
      const delta=nextScrollTop-previousScrollTop;
      if(delta>8)setPillVisible(false);
      else if(delta< -8)setPillVisible(true);
      if(source==='element')lastElementScrollTop=nextScrollTop;
      else lastWindowScrollTop=nextScrollTop;
      if(stopTimer!==undefined)window.clearTimeout(stopTimer);
      stopTimer=window.setTimeout(()=>setPillVisible(true),350);
    };
    const onElementScroll=()=>handleScroll(scrollRoot?.scrollTop ?? 0,'element');
    const onWindowScroll=()=>handleScroll(window.scrollY,'window');
    syncBreakpoint();
    scrollRoot?.addEventListener('scroll',onElementScroll,{passive:true});
    window.addEventListener('scroll',onWindowScroll,{passive:true});
    largeScreen.addEventListener('change',syncBreakpoint);
    return()=>{
      scrollRoot?.removeEventListener('scroll',onElementScroll);
      window.removeEventListener('scroll',onWindowScroll);
      largeScreen.removeEventListener('change',syncBreakpoint);
      if(stopTimer!==undefined)window.clearTimeout(stopTimer);
    };
  },[]);
  useEffect(()=>{if(data.scope==='tenant'&&data.threads.length)markTenantServerThreadsSeen(data.ownerId);let active=true;const changed=async()=>{try{const next=data.scope==='platform'?loadThreads(data.ownerId):await loadTenantThreads(data.ownerId);if(active)setThreads(next);}catch(e){if(active)toast.error(e instanceof Error?e.message:'تعذر قراءة المحادثات');}};window.addEventListener('nl-assistant-change',changed);return()=>{active=false;window.removeEventListener('nl-assistant-change',changed);};},[data.ownerId,data.scope]);
  async function add(){try{const thread=createThread();if(data.scope==='platform')saveThreads(data.ownerId,[thread,...loadThreads(data.ownerId)]);else await saveTenantThread(thread,data.ownerId);setThreads(current=>data.scope==='platform'?[thread,...current]:[thread,...current].slice(0,2));setOpen(false);void navigate({to:'/assistant/$threadId',params:{threadId:thread.id}});}catch(e){toast.error(e instanceof Error?e.message:'تعذر حفظ محادثة جديدة');}}
  async function deleteThread(){if(!remove)return;const deletedId=remove;try{if(data.scope==='platform')saveThreads(data.ownerId,loadThreads(data.ownerId).filter(t=>t.id!==deletedId));else await deleteTenantThread(deletedId);const remaining=data.scope==='platform'?loadThreads(data.ownerId):await loadTenantThreads(data.ownerId);setThreads(remaining);if(path.endsWith(deletedId)){if(remaining.length){void navigate({to:'/assistant/$threadId',params:{threadId:remaining[0].id},replace:true});}else{const fresh=createThread();if(data.scope==='platform')saveThreads(data.ownerId,[fresh]);else await saveTenantThread(fresh);setThreads([fresh]);void navigate({to:'/assistant/$threadId',params:{threadId:fresh.id},replace:true});}}}catch(e){toast.error(e instanceof Error?e.message:'تعذر حذف المحادثة');}finally{setRemove(null);}}
  const handleBack=()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();if(path==='/assistant/settings'){void navigate({to:'/assistant'});return;}let previousPath:string|null=null;try{previousPath=window.sessionStorage.getItem(LAST_NON_ASSISTANT_PATH_KEY);}catch{/* Use the role-aware fallback below when session storage is unavailable. */}if(previousPath&&previousPath.startsWith('/')&&previousPath!=='/assistant'&&!previousPath.startsWith('/assistant/')){void navigate({to:previousPath as never});return;}void navigate({to:data.scope==='platform'?'/platform':'/dashboard'});};
  const list=<div className="flex h-full min-h-0 flex-col"><div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-semibold">المحادثات</h2><Button onClick={()=>void add()} variant="ghost" size="icon" title="محادثة جديدة" aria-label="محادثة جديدة"><Plus/></Button></div><div className="min-h-0 flex-1 space-y-1 overflow-y-auto">{threads.map(t=><div key={t.id} className={`flex min-w-0 items-center gap-1 rounded-md ${path.endsWith(t.id)?'bg-accent':''}`}><Button asChild variant="ghost" className="min-w-0 flex-1 justify-start px-2"><Link to="/assistant/$threadId" params={{threadId:t.id}} onClick={()=>setOpen(false)}><MessageCircle className="shrink-0"/><span className="truncate">{t.title}</span></Link></Button><Button variant="ghost" size="icon-sm" aria-label={`حذف محادثة ${t.title}`} title="حذف المحادثة" onClick={()=>setRemove(t.id)}><Trash2 className="size-3"/></Button></div>)}</div></div>;
  return <div className="relative -mt-5 flex h-full min-h-[300px] flex-col lg:mt-0 lg:min-h-[calc(100dvh-4rem)]"><div className="sticky top-0 z-30 h-0"><div inert={!pillVisible&&!isLargeScreen} className={`absolute start-4 top-8 z-20 w-fit rounded-md border bg-background/95 px-1.5 py-1 transition-[opacity,transform] duration-150 motion-reduce:transition-none motion-reduce:transform-none ${pillVisible?"pointer-events-auto opacity-100 translate-y-0":"pointer-events-none opacity-0 -translate-y-1"} lg:opacity-100 lg:translate-y-0 lg:pointer-events-auto lg:relative lg:mx-3 lg:mt-1 lg:start-auto lg:top-auto`}><header className="inline-flex items-center gap-1"><Button size="sm" variant="ghost" onClick={handleBack} className="h-8 shrink-0 gap-1 px-2"><ArrowRight className="size-4"/>رجوع</Button><Button variant="ghost" size="icon" className="size-8 shrink-0" title="محادثة جديدة" aria-label="محادثة جديدة" onClick={()=>void add()}><Plus/></Button><Button variant="ghost" size="icon" className="size-8 shrink-0" title="إعدادات المساعد" aria-label="إعدادات المساعد" asChild><Link to="/assistant/settings"><KeyRound/></Link></Button></header></div><div className="absolute start-4 top-20 z-20 xl:hidden"><Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label="فتح المحادثات الجانبية" title="فتح المحادثات الجانبية" onClick={()=>setOpen(true)}><PanelRightOpen className="size-4"/></Button></div></div><div className="absolute inset-0 flex min-h-0 gap-5 px-2 lg:relative lg:flex-1 lg:pt-2 lg:px-4"><aside className="hidden w-52 shrink-0 border-e pe-3 xl:block">{list}</aside><div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"><Outlet/></div></div><Sheet open={open} onOpenChange={setOpen}><SheetContent side="right"><SheetHeader><SheetTitle>المحادثات السابقة</SheetTitle></SheetHeader><div className="h-[80dvh] p-4">{list}</div></SheetContent></Sheet><ConfirmDialog open={!!remove} onOpenChange={v=>!v&&setRemove(null)} title="حذف محادثة؟" description="سيُحذف سجل هذه المحادثة نهائيًا من حسابك الحالي." confirmLabel="حذف المحادثة" destructive onConfirm={()=>void deleteThread()}/></div>;
}
