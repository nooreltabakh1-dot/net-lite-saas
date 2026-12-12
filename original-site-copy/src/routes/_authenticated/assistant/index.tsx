import { createFileRoute, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { createThread } from '@/lib/assistant/storage';

type AssistantRouteData = {
  ownerId: string;
  scope: 'platform' | 'tenant';
  threads: { id: string }[];
};

export const Route=createFileRoute('/_authenticated/assistant/')({
  head:()=>({meta:[{title:'محادثات المساعد | NET LITE'},{name:'description',content:'محادثات المساعد الشخصي داخل NET LITE.'},{property:'og:title',content:'محادثات المساعد | NET LITE'},{property:'og:description',content:'محادثات المساعد الشخصي داخل NET LITE.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),
  component: AssistantIndex,
});

function AssistantIndex(){
  const data=useRouterState({select:s=>s.matches.find(match=>match.routeId==='/_authenticated/assistant')?.loaderData as AssistantRouteData|undefined});
  const navigate=useNavigate();
  const started=useRef(false);

  useEffect(()=>{
    if(!data||started.current)return;
    started.current=true;
    const threadId=data.threads[0]?.id??createThread().id;
    void navigate({to:'/assistant/$threadId',params:{threadId},replace:true});
  },[data,navigate]);

  return <div className="flex min-h-40 flex-1 items-center justify-center text-sm text-muted-foreground" role="status">جارٍ فتح المساعد الذكي...</div>;
}
