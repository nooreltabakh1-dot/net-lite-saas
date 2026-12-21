import { createFileRoute, useRouterState } from '@tanstack/react-router';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Thread } from '@/lib/assistant/contracts';
import { createThread, ensureThread, loadTenantThreads, saveTenantThread } from '@/lib/assistant/storage';
const AssistantChat = lazy(() =>
  import('@/components/assistant/chat').then((module) => ({ default: module.AssistantChat }))
);

type AssistantRouteData = {
  ownerId: string;
  scope: 'platform' | 'tenant';
  threads: Thread[];
};

export const Route=createFileRoute('/_authenticated/assistant/$threadId')({
  head:()=>({meta:[{title:'محادثة المساعد الذكي | NET LITE'},{name:'description',content:'تحدث مع مساعد NET LITE عن بيانات نشاطك وإدارة العمليات.'},{property:'og:title',content:'محادثة المساعد الذكي | NET LITE'},{property:'og:description',content:'تحدث مع مساعد NET LITE عن بيانات نشاطك وإدارة العمليات.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),
  component: ThreadPage,
});

function ThreadPage(){
  const {threadId}=Route.useParams();
  return <ThreadContent key={threadId} threadId={threadId}/>;
}

function ThreadContent({threadId}:{threadId:string}){
  const data=useRouterState({select:s=>s.matches.find(match=>match.routeId==='/_authenticated/assistant')?.loaderData as AssistantRouteData|undefined});
  const resolving=useRef(false);
  const [thread,setThread]=useState<Thread>(()=>{
    if(!/^[0-9a-f-]{36}$/i.test(threadId))throw new Error('رابط المحادثة غير صحيح');
    if(data?.scope==='platform')return ensureThread(data.ownerId,threadId).thread;
    const existing=data?.threads.find(item=>item.id===threadId);
    if(existing)return existing;
    const created=createThread();
    created.id=threadId;
    return created;
  });

  useEffect(()=>{
    if(!data||data.scope!=='tenant'||data.threads.some(item=>item.id===threadId)||resolving.current)return;
    resolving.current=true;
    let active=true;
    void loadTenantThreads(data.ownerId).then(threads=>{
      if(!active)return;
      const existing=threads.find(item=>item.id===threadId);
      if(existing)setThread(existing);
      else void saveTenantThread(thread,data.ownerId).catch(error=>toast.error(error instanceof Error?error.message:'تعذر حفظ المحادثة على الخادم'));
    }).catch(error=>toast.error(error instanceof Error?error.message:'تعذر تحميل المحادثة من الخادم'));
    return()=>{active=false;};
  },[data,thread,threadId]);

  useEffect(()=>{
    if(data?.scope==='platform'&&!data.threads.some(item=>item.id===threadId))ensureThread(data.ownerId,threadId);
  },[data,threadId]);

  return (
    <Suspense fallback={<div className="flex min-h-40 flex-1 items-center justify-center text-sm text-muted-foreground" role="status">جارٍ تحميل المحادثة...</div>}>
      <AssistantChat key={thread.id} initial={thread} ownerId={data?.ownerId??''} scope={data?.scope??'tenant'}/>
    </Suspense>
  );
}
