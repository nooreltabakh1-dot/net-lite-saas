import { useEffect, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, CreditCard, RefreshCw, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { Card, EmptyState, ErrorBox, Loading, Pill } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { notifyMerchantOfSubscriptionDecision } from "@/lib/push.functions";

export const Route = createFileRoute("/_authenticated/platform/subscriptions")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "اشتراكات التجار | إدارة المنصة" }] }),
  component: PlatformSubscriptions,
});
const db = supabase as any;
const money = (n:number) => new Intl.NumberFormat("ar-EG",{maximumFractionDigits:2}).format(n)+" جنيه";
const date = (v?:string|null) => v ? new Date(v).toLocaleDateString("ar-EG") : "—";
const left = (v?:string|null) => v ? Math.max(0,Math.ceil((new Date(v).getTime()-Date.now())/86400000)) : 0;

function PlatformSubscriptions() {
  const qc=useQueryClient();
  const [editingMethodId,setEditingMethodId]=useState<string|null>(null);
  const [name,setName]=useState("");
  const [type,setType]=useState<"instapay"|"wallet"|"bank">("wallet");
  const [number,setNumber]=useState("");
  const [instructions,setInstructions]=useState("");
  const [note,setNote]=useState<Record<string,string>>({});
  const [requestPage,setRequestPage]=useState(0);
  const [subscriptionPage,setSubscriptionPage]=useState(0);
  const requests=useQuery({queryKey:["platform-subscription-requests",requestPage],queryFn:async()=>{
    const excludedTenantIds = await getPlatformExcludedTenantIds();
    let requestQuery=db.from("platform_subscription_requests").select("*",{count:"exact"}).order("created_at",{ascending:false});
    let pendingQuery=db.from("platform_subscription_requests").select("id",{count:"exact",head:true}).eq("status","pending");
    for (const excludedId of excludedTenantIds) { requestQuery=requestQuery.neq("tenant_id",excludedId); pendingQuery=pendingQuery.neq("tenant_id",excludedId); }
    const [{data,error,count},{count:pendingCount,error:pendingError}]=await Promise.all([
      requestQuery.range(requestPage*20,(requestPage+1)*20-1),
      pendingQuery,
    ]);
    if(error)throw error;
    if(pendingError)throw pendingError;
    const ids=[...new Set((data??[]).map((r:any)=>r.tenant_id))];
    const tenants=ids.length?await db.from("tenants").select("id,name,slug").in("id",ids):{data:[],error:null};
    if(tenants.error)throw tenants.error;
    const map=new Map((tenants.data??[]).map((t:any)=>[t.id,t]));
    return {rows:(data??[]).map((r:any)=>({...r,tenant:map.get(r.tenant_id)})),count:count??0,pendingCount:pendingCount??0};
  }});
  const subscriptions=useQuery({queryKey:["platform-subscriptions",subscriptionPage],queryFn:async()=>{
    const excludedTenantIds = await getPlatformExcludedTenantIds();
    let tenantQuery=db.from("tenants").select("id,name,slug,status,created_at",{count:"exact"}).order("created_at",{ascending:false});
    for (const excludedId of excludedTenantIds) tenantQuery=tenantQuery.neq("id",excludedId);
    const {data:tenantRows,error:tenantError,count}=await tenantQuery.range(subscriptionPage*20,(subscriptionPage+1)*20-1);
    if(tenantError)throw tenantError;
    const ids=(tenantRows??[]).map((t:any)=>t.id);
    const now=new Date().toISOString();
    let activeCountQuery=db.from("platform_subscriptions").select("id",{count:"exact",head:true}).eq("status","active").gt("ends_at",now);
    let expiredCountQuery=db.from("platform_subscriptions").select("id",{count:"exact",head:true}).not("ends_at","is",null).lte("ends_at",now).neq("status","free");
    for (const excludedId of excludedTenantIds) {
      activeCountQuery=activeCountQuery.neq("tenant_id",excludedId);
      expiredCountQuery=expiredCountQuery.neq("tenant_id",excludedId);
    }
    const [subsResult,activeResult,expiredResult]=await Promise.all([
      ids.length?db.from("platform_subscriptions").select("*").in("tenant_id",ids):Promise.resolve({data:[],error:null}),
      activeCountQuery,
      expiredCountQuery,
    ]);
    if(subsResult.error)throw subsResult.error;
    if(activeResult.error)throw activeResult.error;
    if(expiredResult.error)throw expiredResult.error;
    const map=new Map((subsResult.data??[]).map((s:any)=>[s.tenant_id,s]));
    return {
      rows:(tenantRows??[]).map((t:any)=>({...map.get(t.id),tenant_id:t.id,customer_limit:map.get(t.id)?.customer_limit??10,status:map.get(t.id)?.status??"free",starts_at:map.get(t.id)?.starts_at??null,ends_at:map.get(t.id)?.ends_at??null,tenant:t})),
      count:count??0,
      activeCount:activeResult.count??0,
      expiredCount:expiredResult.count??0,
    };
  }});
  const methods=useQuery({queryKey:["platform-payment-methods-admin"],queryFn:async()=>{
    const {data,error}=await db.from("platform_payment_methods").select("*").order("sort_order");
    if(error)throw error;return data??[];
  }});
  useEffect(()=>{
    const configured=methods.data?.find((method:any)=>method.is_active)??methods.data?.[0];
    if(configured){
      setEditingMethodId(configured.id);
      setName(configured.name??"");
      setType(configured.method_type??"wallet");
      setNumber(configured.account_number??"");
      setInstructions(configured.instructions??"");
    }
  },[methods.data]);
  const review=useMutation({
    mutationFn:async({id,status}: {id:string;status:"approved"|"rejected"})=>{
      if(status==="approved"){
        // Re-read the authoritative row before approval; the cached list may be stale.
        const {data:requestRow,error:requestError}=await db.from("platform_subscription_requests")
          .select("proof_path,status").eq("id",id).maybeSingle();
        if(requestError)throw requestError;
        if(!requestRow||requestRow.status!=="pending")throw new Error("الطلب لم يعد معلقًا. حدّث القائمة وحاول مرة أخرى.");
        if(!requestRow.proof_path)throw new Error("لا يمكن اعتماد الطلب قبل إرفاق إثبات التحويل");
        // Confirm the private Storage object exists and is readable, not merely that a path was saved.
        const {data:proofFile,error:proofError}=await supabase.storage
          .from("platform-subscription-proofs").createSignedUrl(requestRow.proof_path,60);
        if(proofError||!proofFile?.signedUrl)throw new Error("تعذر التحقق من ملف إثبات التحويل. اطلب من التاجر إعادة رفع الإثبات.");
      }
      const user=await supabase.auth.getUser();
      const {data,error}=await db.from("platform_subscription_requests").update({status,admin_note:note[id]??"",reviewed_by:user.data.user?.id??null}).eq("id",id).eq("status","pending").select("id").maybeSingle();
      if(error)throw error;if(!data)throw new Error("تمت مراجعة الطلب بالفعل أو لم يعد معلقًا");
      try { await notifyMerchantOfSubscriptionDecision({ data: { requestId: id } }); }
      catch (notificationError) { console.warn("Could not notify merchant about subscription decision", notificationError); }
    },
    onSuccess:(_,v)=>{toast.success(v.status==="approved"?"تم قبول الطلب وتفعيل/تحديث الاشتراك.":"تم رفض الطلب.");void qc.invalidateQueries({queryKey:["platform-subscription-requests"]});void qc.invalidateQueries({queryKey:["platform-subscriptions"]});void qc.invalidateQueries({queryKey:["merchant-platform-subscription"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر مراجعة الطلب"),
  });
  const saveMethod=useMutation({
    mutationFn:async()=>{
      if(!name.trim()||!number.trim())throw new Error("اكتب اسم طريقة الدفع ورقم التحويل");
      const values={name:name.trim(),method_type:type,account_number:number.trim(),instructions:instructions.trim(),is_active:true,sort_order:1};
      if(editingMethodId){
        const {error:disableError}=await db.from("platform_payment_methods").update({is_active:false}).neq("id",editingMethodId).eq("is_active",true);
        if(disableError)throw disableError;
        const {data,error}=await db.from("platform_payment_methods").update(values).eq("id",editingMethodId).select("id").maybeSingle();
        if(error)throw error;
        if(!data)throw new Error("تعذر العثور على طريقة الدفع الحالية. حدّث الصفحة وحاول مرة أخرى.");
        return data.id;
      }
      const {data,error}=await db.from("platform_payment_methods").insert(values).select("id").single();
      if(error)throw error;
      setEditingMethodId(data.id);
      return data.id;
    },
    onSuccess:()=>{toast.success("تم حفظ طريقة الدفع الوحيدة للتجار");void qc.invalidateQueries({queryKey:["platform-payment-methods-admin"]});void qc.invalidateQueries({queryKey:["platform-payment-methods"]});},
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر حفظ طريقة الدفع"),
  });
  async function openProof(path:string) {
    // Open synchronously from the click handler so popup blockers do not reject
    // the new tab after the asynchronous signed-URL request.
    const proofWindow = window.open("about:blank", "_blank");
    if (!proofWindow) {
      toast.error("المتصفح منع فتح نافذة إثبات التحويل. اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى.");
      return;
    }
    proofWindow.opener = null;
    try {
      const {data,error}=await supabase.storage.from("platform-subscription-proofs").createSignedUrl(path,300);
      if(error||!data?.signedUrl) throw new Error("تعذر فتح إثبات التحويل");
      if(proofWindow.closed) throw new Error("تم إغلاق نافذة إثبات التحويل قبل اكتمال التحميل.");
      proofWindow.location.replace(data.signedUrl);
    } catch(error) {
      if(!proofWindow.closed) proofWindow.close();
      toast.error(error instanceof Error ? error.message : "تعذر فتح إثبات التحويل");
    }
  }
  if(requests.isLoading||subscriptions.isLoading||methods.isLoading)return <Loading label="جارٍ تحميل الاشتراكات وطلبات الدفع..."/>;
  if(requests.error)return <ErrorBox error={requests.error} onRetry={()=>void requests.refetch()}/>;
  if(subscriptions.error)return <ErrorBox error={subscriptions.error} onRetry={()=>void subscriptions.refetch()}/>;
  if(methods.error)return <ErrorBox error={methods.error} onRetry={()=>void methods.refetch()}/>;
  const pendingCount=requests.data.pendingCount;
  return <div className="space-y-6" dir="rtl">
    <div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرجوع للنظرة العامة</Link><h1 className="text-2xl font-bold">اشتراكات التجار</h1><p className="mt-1 text-sm text-muted-foreground">مراجعة التحويلات، تفعيل الاشتراكات، متابعة السعة وموعد الانتهاء، وإدارة طرق الدفع.</p></div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Card className="p-4"><p className="text-xs text-muted-foreground">طلبات تنتظر المراجعة</p><p className="mt-1 text-2xl font-bold">{pendingCount}</p></Card><Card className="p-4"><p className="text-xs text-muted-foreground">اشتراكات نشطة</p><p className="mt-1 text-2xl font-bold">{subscriptions.data.activeCount}</p><p className="text-[10px] text-muted-foreground">على مستوى المنصة</p></Card><Card className="p-4"><p className="text-xs text-muted-foreground">اشتراكات منتهية</p><p className="mt-1 text-2xl font-bold">{subscriptions.data.expiredCount}</p><p className="text-[10px] text-muted-foreground">على مستوى المنصة</p></Card><Card className="p-4"><p className="text-xs text-muted-foreground">إجمالي التجار</p><p className="mt-1 text-2xl font-bold">{subscriptions.data.count}</p></Card></div>

    <section className="space-y-3"><div className="flex items-center justify-between"><div><h2 className="text-lg font-bold">سجل طلبات الاشتراك والدفع</h2><p className="mt-1 text-xs text-muted-foreground">يعرض السجل الطلبات المعلقة والمعتمدة والمرفوضة. عداد الرئيسية يحسب الطلبات التي تنتظر المراجعة فقط.</p></div><Button size="icon" variant="outline" onClick={()=>void requests.refetch()} aria-label="تحديث"><RefreshCw className="size-4"/></Button></div>
      {!requests.data.rows.length?<EmptyState title="لا توجد طلبات في هذه الصفحة" hint="يمكنك الانتقال بين الصفحات أو تحديث القائمة."/>:<div className="grid gap-3">{requests.data.rows.map((r:any)=><Card key={r.id} className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">{r.tenant?.name??"تاجر"}</h3><p className="text-xs text-muted-foreground">{r.tenant?.slug??""} · {date(r.created_at)}</p></div><Pill tone={r.status==="approved"?"success":r.status==="rejected"?"destructive":"warning"}>{r.status==="approved"?"مقبول":r.status==="rejected"?"مرفوض":"قيد المراجعة"}</Pill></div>
        <div className="grid grid-cols-2 gap-2 text-sm"><div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">نوع الطلب</span>{r.request_type==="upgrade"?"زيادة السعة":r.request_type==="renew"?"تجديد":"اشتراك جديد"}</div><div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">عدد العملاء المطلوب</span>{r.requested_customer_limit}</div><div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">المبلغ</span><strong>{money(Number(r.amount))}</strong></div><div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">{r.payment_method_name_snapshot?"طريقة الدفع وقت تقديم الطلب":"الاسم الحالي للطريقة (لا توجد نسخة تاريخية)"}</span>{r.payment_method_name_snapshot??methods.data.find((m:any)=>m.id===r.payment_method_id)?.name??"بيانات غير متاحة"}</div><div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">رقم التحويل منه</span>{r.is_bank_transfer?"تحويل بنكي":r.transfer_from||"—"}</div></div>
        {(r.payment_account_snapshot||r.payment_instructions_snapshot)&&<div className="rounded-lg border p-3 text-xs"><p className="font-semibold">بيانات التحويل وقت تقديم الطلب</p>{r.payment_account_snapshot&&<p className="mt-1" dir="ltr">{r.payment_account_snapshot}</p>}{r.payment_instructions_snapshot&&<p className="mt-1 whitespace-pre-wrap text-muted-foreground">{r.payment_instructions_snapshot}</p>}</div>}
        {r.merchant_note&&<p className="rounded-lg bg-muted/60 p-3 text-xs">ملاحظة التاجر: {r.merchant_note}</p>}{r.proof_path&&<Button variant="outline" className="w-full" onClick={()=>void openProof(r.proof_path)}><CreditCard className="ms-2 size-4"/> عرض إثبات التحويل</Button>}
        {r.status==="pending"&&<><div className="space-y-1"><Label>ملاحظة للتاجر (اختياري)</Label><Textarea rows={2} value={note[r.id]??""} onChange={e=>setNote(v=>({...v,[r.id]:e.target.value}))} placeholder="سبب الرفض أو توضيح للإجراء..."/></div><div className="grid grid-cols-2 gap-2"><Button disabled={review.isPending||!r.proof_path} onClick={()=>review.mutate({id:r.id,status:"approved"})}><CheckCircle2 className="ms-1 size-4"/> قبول وتفعيل</Button><Button disabled={review.isPending} variant="destructive" onClick={()=>review.mutate({id:r.id,status:"rejected"})}><XCircle className="ms-1 size-4"/> رفض الطلب</Button></div>{!r.proof_path&&<p className="text-xs text-destructive">لا يمكن اعتماد الطلب لعدم وجود إثبات تحويل مرفق. يمكن رفضه وطلب إعادة الإرسال.</p>}</>}
        {r.admin_note&&r.status!=="pending"&&<p className="text-xs text-muted-foreground">ملاحظة الإدارة: {r.admin_note}</p>}
      </Card>)}</div>}
      {requests.data.count>20&&<div className="flex items-center justify-between rounded-xl border p-3 text-sm"><Button size="sm" variant="outline" disabled={requestPage===0} onClick={()=>setRequestPage(v=>Math.max(0,v-1))}>السابق</Button><span className="text-muted-foreground">صفحة {requestPage+1} من {Math.ceil(requests.data.count/20)}</span><Button size="sm" variant="outline" disabled={(requestPage+1)*20>=requests.data.count} onClick={()=>setRequestPage(v=>v+1)}>التالي</Button></div>}
    </section>

    <section className="space-y-3"><h2 className="text-lg font-bold">تفاصيل اشتراكات التجار</h2>{!subscriptions.data.rows.length?<EmptyState title="لا توجد اشتراكات في هذه الصفحة"/>:<div className="grid gap-3 md:grid-cols-2">{subscriptions.data.rows.map((s:any)=>{const remaining=left(s.ends_at);const isActive=s.status==="active"&&remaining>0;const total=s.starts_at&&s.ends_at?Math.max(1,(new Date(s.ends_at).getTime()-new Date(s.starts_at).getTime())/86400000):30;const used=s.starts_at&&s.ends_at?Math.min(100,Math.max(0,Math.round((1-remaining/total)*100))):0;return <Card key={s.id??s.tenant_id} className="space-y-3 p-4"><div className="flex items-center justify-between gap-2"><div><h3 className="font-bold">{s.tenant?.name??"تاجر"}</h3><p className="text-xs text-muted-foreground">{s.tenant?.slug??""}</p></div><Pill tone={isActive?"success":s.status==="free"?"muted":"destructive"}>{isActive?"نشط":s.status==="free"?"مجاني":"منتهي"}</Pill></div><div className="grid grid-cols-2 gap-2 text-sm"><p>الحد: <strong>{s.customer_limit} عميل</strong></p><p>المتبقي: <strong>{s.status==="free"?"—":isActive?remaining+" يوم":"0 يوم"}</strong></p><p className="text-xs text-muted-foreground">البداية: {date(s.starts_at)}</p><p className="text-xs text-muted-foreground">الانتهاء: {date(s.ends_at)}</p></div><div className="h-2.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:used+"%"}}/></div></Card>})}</div>}

      {subscriptions.data.count>20&&<div className="flex items-center justify-between rounded-xl border p-3 text-sm"><Button size="sm" variant="outline" disabled={subscriptionPage===0} onClick={()=>setSubscriptionPage(v=>Math.max(0,v-1))}>السابق</Button><span className="text-muted-foreground">صفحة {subscriptionPage+1} من {Math.ceil(subscriptions.data.count/20)}</span><Button size="sm" variant="outline" disabled={(subscriptionPage+1)*20>=subscriptions.data.count} onClick={()=>setSubscriptionPage(v=>v+1)}>التالي</Button></div>}</section>

    <section className="space-y-3">
      <div><h2 className="text-lg font-bold">طريقة الدفع</h2><p className="mt-1 text-xs text-muted-foreground">تظهر للتجار طريقة تحويل واحدة فقط. يمكنك تعديل رقم التحويل والتعليمات من هنا، ولن تظهر أي طرق إضافية للتاجر.</p></div>
      <Card className="space-y-3 border border-sky-500/30 bg-sky-500/[0.04] p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label>اسم طريقة الدفع</Label><Input value={name} onChange={e=>setName(e.target.value)} placeholder="مثال: إنستا باي"/></div>
          <div className="space-y-1"><Label>نوع التحويل</Label><select className="h-10 rounded-lg border bg-background px-3 text-sm" value={type} onChange={e=>setType(e.target.value as typeof type)}><option value="instapay">إنستا باي</option><option value="wallet">محفظة إلكترونية</option><option value="bank">تحويل بنكي</option></select></div>
          <div className="space-y-1 sm:col-span-2"><Label>رقم الحساب أو المحفظة</Label><Input dir="ltr" value={number} onChange={e=>setNumber(e.target.value)} placeholder="رقم التحويل"/></div>
          <div className="space-y-1 sm:col-span-2"><Label>ملاحظات وتعليمات تظهر للتاجر (اختياري)</Label><Textarea rows={3} value={instructions} onChange={e=>setInstructions(e.target.value)} placeholder="اكتب أي تعليمات أو ملاحظات مهمة قبل التحويل"/></div>
        </div>
        <Button className="w-full" disabled={saveMethod.isPending} onClick={()=>saveMethod.mutate()}>{saveMethod.isPending?"جارٍ الحفظ...":editingMethodId?"حفظ بيانات طريقة الدفع":"إضافة طريقة الدفع الوحيدة"}</Button>
      </Card>
    </section>
  </div>;
}
