import { createFileRoute, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { Thread } from '@/lib/assistant/contracts';
import { createThread, ensureThread, saveTenantThread } from '@/lib/assistant/storage';
import { AssistantChat } from '@/components/assistant/chat';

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
  const [thread]=useState<Thread>(()=>{
    if(!/^[0-9a-f-]{36}$/i.test(threadId))throw new Error('رابط المحادثة غير صحيح');
    if(data?.scope==='platform')return ensureThread(data.ownerId,threadId).thread;
    const existing=data?.threads.find(item=>item.id===threadId);
    if(existing)return existing;
    const created=createThread();
    created.id=threadId;
    return created;
  });

  useEffect(()=>{
    if(!data||data.threads.some(item=>item.id===threadId))return;
    if(data.scope==='platform'){
      ensureThread(data.ownerId,threadId);
      return;
    }
    void saveTenantThread(thread).catch(error=>toast.error(error instanceof Error?error.message:'تعذر حفظ المحادثة على الخادم'));
  },[data,thread,threadId]);

  return <AssistantChat key={thread.id} initial={thread} ownerId={data?.ownerId??''} scope={data?.scope??'tenant'}/>;
}
