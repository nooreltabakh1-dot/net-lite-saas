import { useRef, useState, useEffect } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { Check, X, Send, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { ChatStatus } from 'ai';
import { supabase } from '@/integrations/supabase/client';
import { chatEventSchema, explicitDecision, type Thread, type ChatMessage, type ActionPreview } from '@/lib/assistant/contracts';
import { loadThreads, saveThreads, saveTenantThread } from '@/lib/assistant/storage';
import { confirmAssistantAction, sendAssistantBatch } from '@/lib/assistant/actions.functions';
import { refreshData } from '@/lib/data';
import { nowIsoMinute } from '@/lib/rules';
import { Button } from '@/components/ui/button';
import { Conversation, ConversationContent, ConversationScrollButton } from '@/components/ai-elements/conversation';
import { Message, MessageContent, MessageResponse, MessageActions, MessageAction } from '@/components/ai-elements/message';
import { PromptInput, PromptInputTextarea, PromptInputFooter, PromptInputSubmit } from '@/components/ai-elements/prompt-input';
import { Tool, ToolHeader, ToolContent, ToolInput, ToolOutput } from '@/components/ai-elements/tool';
import { Shimmer } from '@/components/ai-elements/shimmer';

export function AssistantChat({initial,ownerId,scope='tenant'}:{initial:Thread;ownerId:string;scope?:'platform'|'tenant'}){
  const [thread,setThread]=useState(initial);const current=useRef(initial);const [input,setInput]=useState('');const [status,setStatus]=useState<ChatStatus>('ready');const [error,setError]=useState('');
  const textarea=useRef<HTMLTextAreaElement>(null);const abort=useRef<AbortController|null>(null);const busy=useRef(false);
  const tenantSaveQueue=useRef<Promise<void>>(Promise.resolve());
  const confirm=useServerFn(confirmAssistantAction);const sendBatch=useServerFn(sendAssistantBatch);const qc=useQueryClient();
  useEffect(()=>{textarea.current?.focus();},[]);
  // Stop any in-flight assistant stream when leaving the chat to avoid background work.
  useEffect(()=>()=>{abort.current?.abort();},[]);
  // Keep the chat canvas at the stable screen height while the mobile keyboard overlays it.
  useEffect(()=>{
    const viewport=window.visualViewport;
    if(!viewport)return;
    const update=()=>{
      const keyboardInset=Math.max(0,Math.round(window.innerHeight-viewport.height-viewport.offsetTop));
      document.documentElement.style.setProperty('--assistant-keyboard-inset',`${keyboardInset}px`);
      document.documentElement.style.setProperty('--assistant-composer-bottom',keyboardInset>80?`${keyboardInset}px`:'calc(0.5rem + env(safe-area-inset-bottom))');
    };
    update();
    viewport.addEventListener('resize',update);
    viewport.addEventListener('scroll',update);
    window.addEventListener('orientationchange',update);
    return()=>{
      viewport.removeEventListener('resize',update);
      viewport.removeEventListener('scroll',update);
      window.removeEventListener('orientationchange',update);
      document.documentElement.style.removeProperty('--assistant-keyboard-inset');
      document.documentElement.style.removeProperty('--assistant-composer-bottom');
    };
  },[]);
  function persistThread(snapshot:Thread):Promise<void>{if(scope==='platform'){try{const threads=loadThreads(ownerId);const found=threads.some(t=>t.id===snapshot.id);if(found)saveThreads(ownerId,threads.map(t=>t.id===snapshot.id?snapshot:t).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)));return Promise.resolve();}catch{setError('تعذر حفظ محادثة إدارة المنصة في هذا المتصفح.');return Promise.resolve();}}const pending=tenantSaveQueue.current.catch(()=>undefined).then(()=>saveTenantThread(snapshot,ownerId));tenantSaveQueue.current=pending.catch(e=>{setError(e instanceof Error?e.message:'تعذر حفظ المحادثة على الخادم');});return tenantSaveQueue.current;}
  function change(fn:(t:Thread)=>Thread,persist=false){const next=fn(current.current);current.current=next;setThread(next);if(persist)void persistThread(next);}
  function appendText(id:string,text:string){change(t=>({...t,messages:t.messages.map(m=>m.id===id?{...m,parts:m.parts.some(p=>p.type==='text')?m.parts.map(p=>p.type==='text'?{...p,text:p.text+text}:p):[{type:'text',text},...m.parts]}:m)}));}
  function actionState(id:string,state:string){change(t=>({...t,messages:t.messages.map(m=>({...m,parts:m.parts.map(p=>p.type==='data-approval'&&p.data.id===id?{...p,data:{...p.data,state}}:p)}))}),true);}
  function addResult(text:string){const message:ChatMessage={id:crypto.randomUUID(),role:'assistant',parts:[{type:'text',text}]};change(t=>({...t,messages:[...t.messages,message],contents:[...t.contents,{role:'model',parts:[{text}]}],updatedAt:nowIsoMinute()}),true);}
  async function decide(action:ActionPreview,approve:boolean,consentText?:string){
    if(scope==='tenant'&&current.current.messages.length+(consentText?2:1)>20){setError('وصلت للحد الأقصى وهو 20 رسالة في هذه المحادثة. ابدأ محادثة جديدة للمتابعة.');return;}
    if(busy.current)return;busy.current=true;setStatus('submitted');setError('');
    if(consentText){const m:ChatMessage={id:crypto.randomUUID(),role:'user',parts:[{type:'text',text:consentText}]};change(t=>({...t,messages:[...t.messages,m],contents:[...t.contents,{role:'user',parts:[{text:consentText}]}]}),true);}else change(t=>({...t,contents:[...t.contents,{role:'user',parts:[{text:`${approve?'أوافق صراحةً على':'ألغي'} العملية ${action.id}: ${action.title}`}]}]}),true);
    try{
      const result=z.object({state:z.string(),error:z.string().nullable().optional(),result:z.unknown().optional()}).parse(await confirm({data:{id:action.id,approve}}));actionState(action.id,result.state);
      if(result.state==='cancelled'){addResult('تم إلغاء العملية؛ لم يتم تنفيذها.');return;}
      if(result.state==='failed'){addResult(`لم تُنفذ العملية: ${result.error||'حدث خطأ'}`);return;}
      if(action.kind==='send_whatsapp'&&['confirmed','running','completed'].includes(result.state)){
        let report=await sendBatch({data:{id:action.id}});
        while(!report.done){addProgress(action.id,report.accepted,report.failed,report.pending);report=await sendBatch({data:{id:action.id}});}
        actionState(action.id,'completed');addResult(`**تقرير الإرسال**\n\n- تم قبول ${report.accepted} رسالة للإرسال.\n- فشل الإرسال: ${report.failed}.\n- نتيجة غير محسومة: ${report.unknown}.\n\nقبول الرسالة لا يثبت وصولها. لن تُعاد المحاولات غير المحسومة تلقائيًا.`);
      }else if(result.state==='completed'){addResult(`تم تنفيذ **${action.title}** بنجاح.\n\n${result.result?JSON.stringify(result.result):''}`);}else{addResult(`حالة العملية: ${result.state}؛ لم يُسجل نجاح بعد.`);}
      await refreshData(qc);
    }catch(e){setError(e instanceof Error?e.message:'تعذر تأكيد العملية');addResult('تعذر إكمال الطلب؛ تحقق من حالة العملية قبل تكرارها، حتى لا تُرسل الرسالة مرتين.');}finally{busy.current=false;setStatus('ready');textarea.current?.focus();}
  }
  function addProgress(id:string,accepted:number,failed:number,pending:number){actionState(id,'running');setError(`جارٍ الإرسال: قُبلت ${accepted} · فشلت ${failed} · متبقية ${pending}`);}
  async function submit(text:string){
    const clean=text.trim();if(!clean||busy.current)return;
    const pending=current.current.messages.flatMap(m=>m.parts.filter(p=>p.type==='data-approval').map(p=>p.data)).filter(a=>['pending','confirmed','running'].includes(a.state));
    const decision=explicitDecision(clean);const one=pending.length===1?pending[0]:undefined;
    if(decision!==null&&one){setInput('');await decide(one,decision,clean);return;}
    if(scope==='tenant'&&current.current.messages.length+2>20){setError('وصلت للحد الأقصى وهو 20 رسالة في هذه المحادثة. ابدأ محادثة جديدة للمتابعة.');return;}
    busy.current=true;setStatus('submitted');setError('');setInput('');textarea.current?.focus();
    const user:ChatMessage={id:crypto.randomUUID(),role:'user',parts:[{type:'text',text:clean}]};const assistant:ChatMessage={id:crypto.randomUUID(),role:'assistant',parts:[]};
    change(t=>({...t,title:t.messages.length?t.title:clean.slice(0,45),updatedAt:nowIsoMinute(),messages:[...t.messages,user,assistant],contents:[...t.contents,{role:'user',parts:[{text:clean}]}]}),true);
    abort.current=new AbortController();let failed=false;let done=false;let timedOut=false;const streamTimeout=window.setTimeout(()=>{timedOut=true;abort.current?.abort();},90_000);
    try{
      const session=await supabase.auth.getSession();if(!session.data.session)throw new Error('انتهت جلسة الدخول');
      const response=await fetch('/api/public/assistant/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.data.session.access_token}`},body:JSON.stringify({threadId:current.current.id,contents:current.current.contents}),signal:abort.current.signal});
      if(!response.ok){const r=z.object({error:z.string().optional()}).safeParse(await response.json());throw new Error(r.success?r.data.error||'تعذر الاتصال':'تعذر الاتصال');}if(!response.body)throw new Error('لم تصل بيانات الرد');
      // Once the server accepts the request, switch into the active chat state even
      // when Gemini starts with a tool call or takes time before its first text token.
      setStatus('streaming');
      const reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
      const process=(line:string)=>{if(!line.trim())return;const event=chatEventSchema.parse(JSON.parse(line));
        if(event.type==='text'){setStatus('streaming');appendText(assistant.id,event.text);}
        if(event.type==='tool'){change(t=>({...t,messages:t.messages.map(m=>m.id===assistant.id?{...m,parts:m.parts.some(p=>p.type==='data-operation'&&p.data.id===event.tool.id)?m.parts.map(p=>p.type==='data-operation'&&p.data.id===event.tool.id?{type:'data-operation',data:{...event.tool,input:event.tool.input}}:p):[...m.parts,{type:'data-operation',data:{...event.tool,input:event.tool.input}}]}:m)}));}
        if(event.type==='approval'){change(t=>({...t,messages:t.messages.map(m=>m.id===assistant.id?{...m,parts:[...m.parts,{type:'data-approval',data:{...event.action}}]}:m)}));}
        if(event.type==='history')change(t=>({...t,contents:event.contents}));
        if(event.type==='done')done=true;
        if(event.type==='error'){failed=true;setError(event.message);}
      };
      try{for(;;){const chunk=await reader.read();if(chunk.done)break;buffer+=decoder.decode(chunk.value,{stream:true});let index=buffer.indexOf('\n');while(index>=0){process(buffer.slice(0,index).replace(/\r$/,''));buffer=buffer.slice(index+1);index=buffer.indexOf('\n');}}buffer+=decoder.decode();if(buffer.trim())process(buffer.replace(/\r$/,''));}finally{reader.releaseLock();}
      if(!done&&!failed){failed=true;setError('انقطع الرد قبل اكتماله؛ آخر الرسائل محفوظة.');}
    }catch(e){failed=true;setError(timedOut?'تأخر رد المساعد أكثر من 90 ثانية؛ أوقفنا الاتصال بدل استمرار التحميل. جرّب إرسال رسالتك مرة أخرى.':e instanceof Error&&e.name==='AbortError'?'تم إيقاف الرد؛ لم يتم تأكيد أي عملية جديدة.':e instanceof Error?e.message:'تعذر إكمال الرد');}
    finally{window.clearTimeout(streamTimeout);const latest={...current.current,updatedAt:nowIsoMinute()};current.current=latest;setThread(latest);await persistThread(latest);busy.current=false;setStatus(failed?'error':'ready');abort.current=null;textarea.current?.focus();}
  }
  return <div className="flex min-h-0 flex-1 flex-col"><Conversation data-assistant-scroll className="min-h-0 border-0 bg-transparent shadow-none" aria-label="محادثة مساعد NET LITE"><ConversationContent className="min-h-full gap-5 border-0 bg-transparent px-2 pt-[123px] pb-36 shadow-none lg:pt-3 lg:pb-3">
    {!thread.messages.length&&!input.trim()&&<div className="flex min-h-40 flex-1 flex-col items-center justify-end gap-4 pb-2 pt-3 text-center"><div className="space-y-1"><h2 className="text-base font-semibold">{scope === "platform" ? "مساعد إدارة المنصة" : "المساعد الذكي"}</h2><p className="text-sm text-muted-foreground">اكتب طلبك أو اختر اختصارًا للبدء</p></div><div className="flex flex-wrap justify-center gap-2">{scope === "platform" ? <><Button variant="outline" onClick={()=>void submit("اعرض ملخص المنصة وأعداد التجار والطلبات")}>ملخص المنصة</Button><Button variant="outline" onClick={()=>void submit("اعرض حسابات التجار وحالاتها")}>حسابات التجار</Button><Button variant="outline" onClick={()=>void submit("اعرض طلبات الانضمام الجديدة")}>طلبات الانضمام</Button></> : <><Button variant="outline" onClick={()=>void submit("اعرض لي ملخص العملاء والمدفوعات هذا الشهر")}>ملخص النشاط</Button><Button variant="outline" onClick={()=>void submit("اعرض العملاء اللي عليهم فلوس")}>العملاء غير المسددين</Button><Button variant="outline" onClick={()=>void submit("اعرض الحجوزات الجديدة")}>الحجوزات</Button></>}</div></div>}
    {thread.messages.map(message=><Message key={message.id} from={message.role}><MessageContent className={message.role==='user'?'group-[.is-user]:bg-primary group-[.is-user]:text-primary-foreground break-words':'w-full break-words'}>
      {message.parts.map((part,index)=>part.type==='text'?<MessageResponse key={index}>{part.text}</MessageResponse>:part.type==='data-operation'?<Tool key={part.data.id} defaultOpen={false}><ToolHeader title={part.data.title} type="dynamic-tool" toolName={part.data.name} state={part.data.state}/><ToolContent><ToolInput input={part.data.input}/><ToolOutput output={part.data.output} errorText={part.data.error}/></ToolContent></Tool>:part.type==='data-approval'?<Approval key={part.data.id} action={part.data} busy={status==='submitted'||status==='streaming'} onDecide={approve=>void decide(part.data,approve)}/>:null)}
    </MessageContent>{message.role==='assistant'&&message.parts.some(p=>p.type==='text')&&<MessageActions><MessageAction tooltip="نسخ الرد" label="نسخ الرد" onClick={()=>{void navigator.clipboard.writeText(message.parts.filter(p=>p.type==='text').map(p=>p.text).join('\n')).then(()=>toast.success('تم نسخ الرد'));}}><Copy className="size-3"/></MessageAction></MessageActions>}</Message>)}
    {status==='submitted'&&<div className="py-2 text-sm"><Shimmer>جارٍ مراجعة NET LITE…</Shimmer></div>}
  </ConversationContent><ConversationScrollButton className="nl-assistant-scroll-button" aria-label="آخر الرسائل"/></Conversation>
    <div onClick={event=>{if(!(event.target as HTMLElement).closest("button"))textarea.current?.focus();}} className="nl-assistant-composer-shell pointer-events-auto fixed inset-x-[4%] bottom-[var(--assistant-composer-bottom,calc(0.5rem+env(safe-area-inset-bottom)))] z-50 flex flex-col gap-2 overflow-hidden rounded-[1.75rem] border border-border bg-background p-2 lg:static lg:inset-auto lg:z-auto lg:w-full lg:shrink-0 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0">
      {error&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-destructive ps-3 text-sm text-destructive"><span>{error}</span></div>}
      <PromptInput accept="text/plain" onSubmit={({text})=>submit(text)} className="nl-assistant-composer shrink-0"><PromptInputTextarea ref={textarea} submitOnEnter={false} value={input} onChange={e=>{const element=e.currentTarget;element.style.height='auto';const nextHeight=Math.min(144,Math.max(44,element.scrollHeight));element.style.height=`${nextHeight}px`;setInput(element.value);}} placeholder="اكتب طلبك…" aria-label="رسالتك للمساعد" className="field-sizing-content min-h-11 max-h-36 overflow-y-auto resize-none pe-14 py-2.5 text-base md:text-sm"/><PromptInputFooter className="absolute inset-y-0 end-2 flex items-end justify-end pb-2"><PromptInputSubmit status={status} onStop={()=>abort.current?.abort()} disabled={!input.trim()&&status!=='submitted'&&status!=='streaming'} aria-label={status==='submitted'||status==='streaming'?'إيقاف الرد':'إرسال الرسالة'} className="size-9 rounded-md">{status==='ready'||status==='error'?<Send className="size-4"/>:undefined}</PromptInputSubmit></PromptInputFooter></PromptInput>
    </div>
  </div>;
}
function Approval({action,busy,onDecide}:{action:ActionPreview;busy:boolean;onDecide:(approve:boolean)=>void}){const pending=action.state==='pending';const resume=['confirmed','running'].includes(action.state);return <section className="space-y-3 rounded-md border border-warning/40 bg-warning-soft p-4 text-foreground"><h3 className="font-bold">{action.title}{action.count!==undefined?` · ${action.count} مستلم`:''}</h3><p className="whitespace-pre-wrap text-sm">{action.detail}</p>{action.recipients&&<details><summary className="cursor-pointer text-sm font-medium">قائمة المستلمين والرسائل ({action.recipients.length})</summary><div className="mt-3 max-h-72 space-y-4 overflow-y-auto">{action.recipients.map(r=><div key={r.phone} className="border-b pb-3"><p className="font-semibold">{r.name} · <bdi>{r.phone}</bdi></p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{r.text}</p></div>)}</div></details>}{pending?<div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={()=>onDecide(true)} variant={action.kind==='send_whatsapp'?'whatsapp':'default'}><Check/>تأكيد {action.kind==='send_whatsapp'?'الإرسال':'التنفيذ'}</Button><Button disabled={busy} variant="outline" onClick={()=>onDecide(false)}><X/>إلغاء</Button></div>:resume?<Button disabled={busy} variant="outline" onClick={()=>onDecide(true)}>استكمال الإرسال المتبقي</Button>:<p className="text-sm font-medium">{action.state==='completed'?'تم التنفيذ':action.state==='cancelled'?'تم الإلغاء':action.state==='failed'?'فشلت العملية':action.state}</p>}</section>;}

