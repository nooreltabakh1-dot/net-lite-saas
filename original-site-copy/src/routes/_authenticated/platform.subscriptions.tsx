import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, CreditCard, RefreshCw, Search, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { formatDate } from "@/lib/rules";
import { Card, EmptyState, ErrorBox, Loading, Pill, Segmented } from "@/components/app/common";
import { useAccumulatedPages } from "@/components/app/show-more";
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
const money = (n:number) => new Intl.NumberFormat("ar-EG-u-nu-latn",{maximumFractionDigits:2}).format(n)+" جنيه";
const date = (v?:string|null) => v ? formatDate(v) : "—";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function cleanupReviewedPaymentDetails(id:string, proofPath:string|null) {
  if(proofPath) {
    const {error:removeError}=await supabase.storage.from("platform-subscription-proofs").remove([proofPath]);
    if(removeError) throw removeError;
  }
  const {error:clearError}=await db.from("platform_subscription_requests").update({
    proof_path:null,
    transfer_from:"",
    is_bank_transfer:false,
    merchant_note:"",
    payment_method_id:null,
    payment_method_name_snapshot:null,
    payment_method_type_snapshot:null,
    payment_account_snapshot:null,
    payment_instructions_snapshot:null,
  }).eq("id",id).in("status",["approved","rejected"]);
  if(clearError) throw clearError;
}



type RequestFilter = "early_renew" | "expired" | "subscribe" | "upgrade";
const requestFilters: {id:RequestFilter;label:string}[] = [
  {id:"subscribe",label:"طلبات الاشتراك"},
  {id:"early_renew",label:"طلبات التجديد المبكر"},
  {id:"upgrade",label:"طلبات زيادة العملاء"},
  {id:"expired",label:"منتهي الاشتراك"},
];

function PlatformSubscriptions() {
  const qc=useQueryClient();
  const [filter,setFilter]=useState<RequestFilter>("subscribe");
  const [searchInput,setSearchInput]=useState("");
  const [searchTerm,setSearchTerm]=useState("");
  const [note,setNote]=useState<Record<string,string>>({});
  const [requestPage,setRequestPage]=useState(0);
  const autoCleanupAttempted=useRef(new Set<string>());

  const requests=useQuery({
    queryKey:["platform-subscription-requests-redesign",filter,searchTerm,requestPage],
    queryFn:async()=>{
      const excludedTenantIds=await getPlatformExcludedTenantIds();
      let matchedTenantIds:string[]|null=null;

      if(searchTerm){
        const term=searchTerm.replace(/[,%()]/g," ").trim();
        const [byName,bySlug,byId]=await Promise.all([
          db.from("tenants").select("id").ilike("name",`%${term}%`),
          db.from("tenants").select("id").ilike("slug",`%${term}%`),
          uuidPattern.test(term)?db.from("tenants").select("id").eq("id",term):Promise.resolve({data:[],error:null}),
        ]);
        for(const result of [byName,bySlug,byId]) if(result.error) throw result.error;
        matchedTenantIds=[...new Set([
          ...(byName.data??[]).map((x:any)=>x.id),
          ...(bySlug.data??[]).map((x:any)=>x.id),
          ...(byId.data??[]).map((x:any)=>x.id),
        ].filter(Boolean))].filter(id=>!excludedTenantIds.includes(id));
      }

      let requestQuery=db.from("platform_subscription_requests").select("*",{count:"exact"}).order("created_at",{ascending:false});
      for(const excludedId of excludedTenantIds) requestQuery=requestQuery.neq("tenant_id",excludedId);
      if(searchTerm){
        if(!matchedTenantIds?.length) requestQuery=requestQuery.eq("tenant_id","00000000-0000-0000-0000-000000000000");
        else requestQuery=requestQuery.in("tenant_id",matchedTenantIds);
      }
      if(filter==="early_renew") requestQuery=requestQuery.eq("request_type","early_renew");
      if(filter==="subscribe") requestQuery=requestQuery.in("request_type",["subscribe","renew"]).or("status.eq.pending,proof_path.not.is.null,payment_method_id.not.is.null,payment_method_name_snapshot.not.is.null,payment_method_type_snapshot.not.is.null,payment_account_snapshot.not.is.null,payment_instructions_snapshot.not.is.null");
      if(filter==="upgrade") requestQuery=requestQuery.eq("request_type","upgrade");

      const [pageResult,totalResult,pendingResult]=await Promise.all([
        requestQuery.range(requestPage*20,(requestPage+1)*20-1),
        (async()=>{
          let q=db.from("platform_subscription_requests").select("id",{count:"exact",head:true});
          for(const id of excludedTenantIds) q=q.neq("tenant_id",id);
          return q;
        })(),
        (async()=>{
          let q=db.from("platform_subscription_requests").select("id",{count:"exact",head:true}).eq("status","pending");
          for(const id of excludedTenantIds) q=q.neq("tenant_id",id);
          return q;
        })(),
      ]);
      if(pageResult.error) throw pageResult.error;
      if(totalResult.error) throw totalResult.error;
      if(pendingResult.error) throw pendingResult.error;

      const rows=pageResult.data??[];
      const ids=[...new Set(rows.map((r:any)=>r.tenant_id))];
      const [tenantsResult,subsResult,customerCountResults,methodsResult]=await Promise.all([
        ids.length?db.from("tenants").select("id,name,slug").in("id",ids):Promise.resolve({data:[],error:null}),
        ids.length?db.from("platform_subscriptions").select("tenant_id,customer_limit,starts_at,ends_at,status").in("tenant_id",ids):Promise.resolve({data:[],error:null}),
        Promise.all(ids.map(async(tenantId:string)=>{
          const result=await db.from("customers").select("id",{count:"exact",head:true}).eq("tenant_id",tenantId).neq("status","archived");
          return {tenantId,...result};
        })),
        rows.length?db.from("platform_payment_methods").select("id,name").in("id",[...new Set(rows.map((r:any)=>r.payment_method_id).filter(Boolean))]):Promise.resolve({data:[],error:null}),
      ]);
      for(const result of [tenantsResult,subsResult,methodsResult]) if(result.error) throw result.error;
      for(const result of customerCountResults) if(result.error) throw result.error;

      const tenantMap=new Map((tenantsResult.data??[]).map((x:any)=>[x.id,x]));
      const subscriptionMap=new Map((subsResult.data??[]).map((x:any)=>[x.tenant_id,x]));
      const customerCounts=new Map<string,number>(customerCountResults.map((x:any)=>[x.tenantId,x.count??0]));
      const methodMap=new Map((methodsResult.data??[]).map((x:any)=>[x.id,x.name]));

      return {
        rows:rows.map((r:any)=>({
          ...r,
          tenant:tenantMap.get(r.tenant_id),
          subscription:subscriptionMap.get(r.tenant_id),
          customerCount:customerCounts.get(r.tenant_id)??0,
          paymentMethodName:r.payment_method_name_snapshot??methodMap.get(r.payment_method_id)??"بيانات غير متاحة",
        })),
        count:pageResult.count??0,
        totalCount:totalResult.count??0,
        pendingCount:pendingResult.count??0,
      };
    },
  });

  const cleanupCandidates=useQuery({
    queryKey:["platform-reviewed-payment-cleanup-candidates"],
    queryFn:async()=>{
      const all:any[]=[];
      const batchSize=500;
      for(let offset=0;;offset+=batchSize){
        const {data,error}=await db.from("platform_subscription_requests")
          .select("id,status,proof_path,transfer_from,is_bank_transfer,merchant_note,payment_method_id,payment_method_name_snapshot,payment_method_type_snapshot,payment_account_snapshot,payment_instructions_snapshot")
          .in("status",["approved","rejected"])
          .order("reviewed_at",{ascending:false})
          .range(offset,offset+batchSize-1);
        if(error)throw error;
        const batch=data??[];
        all.push(...batch);
        if(batch.length<batchSize)break;
      }
      return all.filter((row:any)=>Boolean(
        row.proof_path || row.transfer_from || row.is_bank_transfer || row.merchant_note ||
        row.payment_method_id || row.payment_method_name_snapshot || row.payment_method_type_snapshot ||
        row.payment_account_snapshot || row.payment_instructions_snapshot
      ));
    },
    staleTime:0,
  });

  const accumulatedRequests = useAccumulatedPages(requestPage, requests.data?.rows);

  const expiredMerchants=useQuery({
    queryKey:["platform-expired-subscriptions",searchTerm],
    enabled:filter==="expired",
    queryFn:async()=>{
      const excludedTenantIds=await getPlatformExcludedTenantIds();
      let matchedTenantIds:string[]|null=null;
      if(searchTerm){
        const term=searchTerm.replace(/[,%()]/g," ").trim();
        const [byName,bySlug,byId]=await Promise.all([
          db.from("tenants").select("id").ilike("name",`%${term}%`),
          db.from("tenants").select("id").ilike("slug",`%${term}%`),
          uuidPattern.test(term)?db.from("tenants").select("id").eq("id",term):Promise.resolve({data:[],error:null}),
        ]);
        for(const result of [byName,bySlug,byId]) if(result.error) throw result.error;
        matchedTenantIds=[...new Set([
          ...(byName.data??[]).map((x:any)=>x.id),
          ...(bySlug.data??[]).map((x:any)=>x.id),
          ...(byId.data??[]).map((x:any)=>x.id),
        ].filter(Boolean))].filter(id=>!excludedTenantIds.includes(id));
      }

      const graceCutoff=new Date(Date.now()-30*86400000).toISOString();
      let query=db.from("platform_subscriptions")
        .select("tenant_id,customer_limit,starts_at,ends_at,status",{count:"exact"})
        .eq("status","expired")
        .gt("ends_at",graceCutoff)
        .order("ends_at",{ascending:true});
      for(const id of excludedTenantIds) query=query.neq("tenant_id",id);
      if(searchTerm){
        if(!matchedTenantIds?.length) query=query.eq("tenant_id","00000000-0000-0000-0000-000000000000");
        else query=query.in("tenant_id",matchedTenantIds);
      }
      const {data,error,count}=await query.limit(500);
      if(error) throw error;
      const rows=data??[];
      const ids=[...new Set(rows.map((row:any)=>row.tenant_id))];
      const [tenantsResult,customerCounts]=await Promise.all([
        ids.length?db.from("tenants").select("id,name,slug").in("id",ids):Promise.resolve({data:[],error:null}),
        Promise.all(ids.map(async(tenantId:string)=>{
          const result=await db.from("customers").select("id",{count:"exact",head:true})
            .eq("tenant_id",tenantId).neq("status","archived");
          return {tenantId,...result};
        })),
      ]);
      if(tenantsResult.error) throw tenantsResult.error;
      for(const result of customerCounts) if(result.error) throw result.error;
      const tenantMap=new Map((tenantsResult.data??[]).map((row:any)=>[row.id,row]));
      const countMap=new Map<string,number>(customerCounts.map((row:any)=>[row.tenantId,row.count??0]));
      return {
        rows:rows.map((row:any)=>{
          const graceEndsAt=new Date(new Date(row.ends_at).getTime()+30*86400000).toISOString();
          return {
            ...row,
            tenant:tenantMap.get(row.tenant_id),
            customerCount:countMap.get(row.tenant_id)??0,
            graceEndsAt,
            graceDaysLeft:Math.max(0,Math.ceil((new Date(graceEndsAt).getTime()-Date.now())/86400000)),
          };
        }),
        count:count??rows.length,
      };
    },
  });

  useEffect(()=>{
    const candidates=cleanupCandidates.data??[];
    if(!candidates.length)return;
    let cancelled=false;
    void (async()=>{
      let didCleanup=false;
      for(const row of candidates){
        if(cancelled)break;
        if(autoCleanupAttempted.current.has(row.id))continue;
        autoCleanupAttempted.current.add(row.id);
        try{
          await cleanupReviewedPaymentDetails(row.id,row.proof_path??null);
          didCleanup=true;
        }catch(cleanupError){
          console.warn("Automatic cleanup of a reviewed subscription payment proof failed",row.id,cleanupError);
        }
      }
      if(!cancelled&&didCleanup){
        void qc.invalidateQueries({queryKey:["platform-reviewed-payment-cleanup-candidates"]});
        void qc.invalidateQueries({queryKey:["platform-subscription-requests-redesign"]});
      }
    })();
    return ()=>{cancelled=true;};
  },[cleanupCandidates.data,qc]);

  const review=useMutation({
    mutationFn:async({id,status}: {id:string;status:"approved"|"rejected"})=>{
      const decisionNote=(note[id]??"").trim();
      if(status==="rejected"&&!decisionNote)throw new Error("اكتب سبب رفض الطلب قبل تأكيد الرفض.");
      const {data:requestRow,error:requestError}=await db.from("platform_subscription_requests")
        .select("proof_path,status").eq("id",id).maybeSingle();
      if(requestError)throw requestError;
      if(!requestRow||requestRow.status!=="pending")throw new Error("الطلب لم يعد معلقًا. حدّث القائمة وحاول مرة أخرى.");
      if(status==="approved"){
        if(!requestRow.proof_path)throw new Error("لا يمكن اعتماد الطلب قبل إرفاق إثبات التحويل");
        // Keep the existing database approval guard: the proof must exist before the status transition.
        const {data:proofFile,error:proofError}=await supabase.storage
          .from("platform-subscription-proofs").createSignedUrl(requestRow.proof_path,60);
        if(proofError||!proofFile?.signedUrl)throw new Error("تعذر التحقق من ملف إثبات التحويل. اطلب من التاجر إعادة رفع الإثبات.");
      }
      const user=await supabase.auth.getUser();
      const {data,error}=await db.from("platform_subscription_requests")
        .update({status,admin_note:decisionNote,reviewed_by:user.data.user?.id??null})
        .eq("id",id).eq("status","pending").select("id").maybeSingle();
      if(error)throw error;
      if(!data)throw new Error("تمت مراجعة الطلب بالفعل أو لم يعد معلقًا");
      try { await notifyMerchantOfSubscriptionDecision({data:{requestId:id}}); }
      catch(notificationError) { console.warn("Could not notify merchant about subscription decision",notificationError); }
      let cleanupFailed=false;
      try { await cleanupReviewedPaymentDetails(id,requestRow.proof_path??null); }
      catch(cleanupError) {
        cleanupFailed=true;
        console.warn("Subscription decision saved, but payment proof cleanup needs retry",cleanupError);
      }
      return {cleanupFailed};
    },
    onSuccess:(result,v)=>{
      if(result.cleanupFailed) toast.warning("تم تسجيل القرار، لكن تعذر حذف بيانات وإثبات الدفع. استخدم زر إعادة المحاولة.");
      else toast.success(v.status==="approved"?"تم قبول الطلب وحذف إثبات الدفع وبيانات التحويل.":"تم رفض الطلب وحذف إثبات الدفع وبيانات التحويل.");
      void qc.invalidateQueries({queryKey:["platform-subscription-requests-redesign"]});
      void qc.invalidateQueries({queryKey:["merchant-platform-subscription"]});
    },
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر مراجعة الطلب"),
  });

  const cleanupReviewed=useMutation({
    mutationFn:async(id:string)=>{
      const {data,error}=await db.from("platform_subscription_requests")
        .select("proof_path,status").eq("id",id).maybeSingle();
      if(error)throw error;
      if(!data||!["approved","rejected"].includes(data.status))throw new Error("يمكن حذف بيانات الدفع بعد تسجيل قرار الموافقة أو الرفض فقط.");
      await cleanupReviewedPaymentDetails(id,data.proof_path??null);
    },
    onSuccess:()=>{
      toast.success("تم حذف إثبات الدفع وبيانات التحويل.");
      void qc.invalidateQueries({queryKey:["platform-subscription-requests-redesign"]});
    },
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر حذف بيانات الدفع"),
  });

  async function openProof(path:string) {
    const proofWindow=window.open("about:blank","_blank");
    if(!proofWindow){toast.error("المتصفح منع فتح نافذة إثبات التحويل. اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى.");return;}
    proofWindow.opener=null;
    try{
      const {data,error}=await supabase.storage.from("platform-subscription-proofs").createSignedUrl(path,300);
      if(error||!data?.signedUrl)throw new Error("تعذر فتح إثبات التحويل");
      if(proofWindow.closed)throw new Error("تم إغلاق نافذة إثبات التحويل قبل اكتمال التحميل.");
      proofWindow.location.replace(data.signedUrl);
    }catch(error){
      if(!proofWindow.closed)proofWindow.close();
      toast.error(error instanceof Error?error.message:"تعذر فتح إثبات التحويل");
    }
  }

  if(requests.isLoading || (filter==="expired" && expiredMerchants.isLoading))return <Loading label={filter==="expired"?"جارٍ تحميل التجار منتهي الاشتراك...":"جارٍ تحميل طلبات الاشتراكات..."} />;
  if(requests.error)return <ErrorBox error={requests.error} onRetry={()=>void requests.refetch()} />;
  if(filter==="expired" && expiredMerchants.error)return <ErrorBox error={expiredMerchants.error} onRetry={()=>void expiredMerchants.refetch()} />;

  return <div className="space-y-5" dir="rtl">
    <div>
      <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرجوع للمنصة</Link>
      <h1 className="text-2xl font-bold">الاشتراكات والباقات</h1>
      <p className="mt-1 text-sm text-muted-foreground">تابع طلبات الاشتراك والتجديد، وراجع التجار داخل مهلة الاحتفاظ بعد انتهاء اشتراكهم.</p>
    </div>

    <form className="flex gap-2" onSubmit={e=>{e.preventDefault();setRequestPage(0);setSearchTerm(searchInput.trim());}}>
      <div className="relative min-w-0 flex-1">
        <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/>
        <Input className="pe-9" value={searchInput} onChange={e=>setSearchInput(e.target.value)} placeholder="ابحث باسم التاجر أو رابط النشاط أو المعرّف"/>
      </div>
      <Button type="submit" disabled={requests.isFetching}><Search className="ms-1 size-4"/> بحث</Button>
      {searchTerm&&<Button type="button" variant="outline" onClick={()=>{setSearchInput("");setSearchTerm("");setRequestPage(0);}}>مسح</Button>}
    </form>

    <p className="text-xs text-muted-foreground">
      إجمالي الطلبات: <strong className="text-foreground">{requests.data.totalCount}</strong>
      <span className="mx-2">•</span>
      الطلبات المنتظرة للمراجعة: <strong className="text-foreground">{requests.data.pendingCount}</strong>
      {searchTerm&&<><span className="mx-2">•</span>نتائج البحث في القسم الحالي: <strong className="text-foreground">{filter==="expired"?(expiredMerchants.data?.count??0):requests.data.count}</strong></>}
    </p>

    <Segmented value={filter} onChange={(value) => {setFilter(value);setRequestPage(0);}} options={requestFilters.map((item) => ({value:item.id,label:item.label}))} />

    <div className="flex items-center justify-between gap-2">
      <div><h2 className="font-bold">{requestFilters.find(x=>x.id===filter)?.label}</h2><p className="text-xs text-muted-foreground">{filter==="expired"?"التجار داخل مهلة الاحتفاظ البالغة 30 يومًا من تاريخ انتهاء الاشتراك.":"الطلبات مرتبة من الأحدث إلى الأقدم."}</p></div>
      <Button size="icon" variant="outline" onClick={()=>{void requests.refetch();if(filter==="expired")void expiredMerchants.refetch();}} aria-label="تحديث الطلبات"><RefreshCw className="size-4"/></Button>
    </div>

    {filter==="expired" ? (
      !expiredMerchants.data?.rows.length
        ? <EmptyState title={searchTerm?"مفيش تجار منتهي اشتراكهم مطابقين للبحث":"لا يوجد تجار داخل مهلة الاحتفاظ حاليًا"} hint="التاجر بيظهر هنا لمدة 30 يومًا من تاريخ انتهاء اشتراكه."/>
        : <div className="grid gap-3">
          {expiredMerchants.data.rows.map((r:any)=><Card key={r.tenant_id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-bold"><a href={`/platform/tenants/${r.tenant_id}`} className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{r.tenant?.name??"تاجر غير معروف"}</a></h3>
                <p className="mt-1 break-all text-xs text-muted-foreground">{r.tenant?.slug??r.tenant_id}</p>
              </div>
              <Pill tone="warning">منتهي الاشتراك</Pill>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">السعة المدفوعة السابقة</span><strong>{r.customer_limit} عميل</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">العملاء الحاليون</span><strong>{r.customerCount} عميل</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">تاريخ انتهاء الاشتراك</span><strong>{date(r.ends_at)}</strong></div>
            </div>
            <div className="rounded-lg border p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">المتبقي من مهلة التجديد</span>
                <strong className={r.graceDaysLeft<=5?"text-destructive":"text-primary"}>{r.graceDaysLeft} يوم</strong>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">تنتهي المهلة في {date(r.graceEndsAt)}.</p>
            </div>
            <p className="rounded-lg bg-amber-500/10 p-3 text-xs leading-6 text-amber-800 dark:text-amber-200">
              كل بيانات التاجر محفوظة خلال المهلة. إذا لم يجدد، سيتم تحويله للخطة المجانية بحد 10 عملاء، مع الاحتفاظ بأقدم 10 عملاء وحذف العملاء الأحدث وبياناتهم المرتبطة.
            </p>
          </Card>)}
        </div>
    ) : !accumulatedRequests.length
      ? <EmptyState title={searchTerm?"مفيش طلبات مطابقة للبحث":"لا توجد طلبات في هذا القسم"} hint="جرّب تغيير كلمة البحث أو الانتقال لقسم آخر."/>
      : <div className="grid gap-3">
        {accumulatedRequests.map((r:any)=>{
          const isUpgrade=r.request_type==="upgrade";
          const isEarlyRenew=r.request_type==="early_renew";
          const isExpiredRenew=r.request_type==="renew";
          const currentLimit=Number(r.subscription?.customer_limit??10);
          const requestedLimit=Number(r.requested_customer_limit??0);
          const isActive=r.subscription?.status==="active"&&r.subscription?.ends_at&&new Date(r.subscription.ends_at).getTime()>Date.now();
          return <Card key={r.id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-bold"><a href={`/platform/tenants/${r.tenant_id}`} className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{r.tenant?.name??"تاجر غير معروف"}</a></h3>
                <p className="mt-1 break-all text-xs text-muted-foreground">{r.tenant?.slug??r.tenant_id}</p>
                <p className="mt-1 text-xs text-muted-foreground">{date(r.created_at)}</p>
              </div>
              <Pill tone={r.status==="approved"?"success":r.status==="rejected"?"destructive":"warning"}>{r.status==="approved"?"مقبول":r.status==="rejected"?"مرفوض":"قيد المراجعة"}</Pill>
            </div>

            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">نوع الطلب</span><strong>{isUpgrade?"زيادة عدد العملاء":isEarlyRenew?"تجديد مبكر":isExpiredRenew?"تجديد اشتراك":"اشتراك جديد"}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">الحد الحالي</span><strong>{currentLimit} عميل</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">الحد المطلوب</span><strong>{requestedLimit} عميل</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">العملاء المستخدمون</span><strong>{r.customerCount} عميل</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">المبلغ</span><strong>{money(Number(r.amount))}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">طريقة الدفع</span><strong>{r.paymentMethodName}</strong></div>
            </div>

            <div className="rounded-lg border p-3 text-xs">
              <p className="font-semibold">حالة الاشتراك الحالي</p>
              <p className="mt-1">الحالة: {isActive?"نشط":r.subscription?.status==="expired"?"منتهي":r.subscription?.status==="free"?"مجاني":"غير مسجل"}</p>
              <p className="mt-1">بداية الدورة الحالية: {date(r.subscription?.starts_at)}</p>
              <p className="mt-1">تاريخ الانتهاء الحالي: {date(r.subscription?.ends_at)}</p>
              {isUpgrade&&<p className="mt-2 font-semibold text-primary">عند الموافقة: زيادة الحد إلى {requestedLimit} عميل مع الاحتفاظ بنفس الاشتراك وتاريخ انتهائه.</p>}
              {isEarlyRenew&&<p className="mt-2 font-semibold text-primary">عند الموافقة: إضافة شهر بعد نهاية الاشتراك الحالي مع الاحتفاظ بالأيام المتبقية إذا كان الاشتراك لا يزال ساريًا.</p>}
              {isExpiredRenew&&<p className="mt-2 font-semibold text-primary">عند الموافقة: بدء شهر جديد من تاريخ الموافقة لأن الاشتراك السابق انتهى.</p>}
              {!isUpgrade&&!isEarlyRenew&&!isExpiredRenew&&<p className="mt-2 font-semibold text-primary">عند الموافقة: تفعيل اشتراك مدفوع لمدة شهر وفق السعة المطلوبة.</p>}
            </div>

            {(r.payment_account_snapshot||r.payment_instructions_snapshot)&&<div className="rounded-lg border p-3 text-xs">
              <p className="font-semibold">بيانات التحويل وقت تقديم الطلب</p>
              {r.payment_account_snapshot&&<p className="mt-1" dir="ltr">{r.payment_account_snapshot}</p>}
              {r.payment_instructions_snapshot&&<p className="mt-1 whitespace-pre-wrap text-muted-foreground">{r.payment_instructions_snapshot}</p>}
            </div>}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <p>رقم التحويل منه: <strong>{r.is_bank_transfer?"تحويل بنكي":r.transfer_from||"—"}</strong></p>
              <p>تاريخ الطلب: <strong>{date(r.created_at)}</strong></p>
            </div>
            {r.merchant_note&&<p className="rounded-lg bg-muted/60 p-3 text-xs">ملاحظة التاجر: {r.merchant_note}</p>}
            {r.proof_path&&<Button type="button" variant="outline" className="w-full" onClick={()=>void openProof(r.proof_path)}><CreditCard className="ms-2 size-4"/> عرض إثبات التحويل</Button>}

            {r.status==="pending"&&<>
              <div className="space-y-1"><Label>ملاحظة للتاجر (اختياري عند القبول، وإلزامي عند الرفض)</Label><Textarea rows={2} value={note[r.id]??""} onChange={e=>setNote(v=>({...v,[r.id]:e.target.value}))} placeholder="اكتب سبب الرفض أو توضيحًا للتاجر..."/></div>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" disabled={review.isPending||!r.proof_path} onClick={()=>{
                  const message=isUpgrade
                    ? `تأكيد زيادة سعة التاجر من ${currentLimit} إلى ${requestedLimit} عميل، مع الاحتفاظ بنفس الاشتراك وتاريخ الانتهاء؟`
                    : isEarlyRenew
                      ? "تأكيد قبول التجديد المبكر وإضافة شهر بعد نهاية الاشتراك الحالي؟"
                      : isExpiredRenew
                        ? "تأكيد قبول التجديد وبدء شهر جديد من تاريخ الموافقة؟"
                        : "تأكيد قبول الطلب وتفعيل الاشتراك لمدة شهر؟";
                  if(window.confirm(message)) review.mutate({id:r.id,status:"approved"});
                }}><CheckCircle2 className="ms-1 size-4"/>{isUpgrade?"قبول زيادة العملاء":isEarlyRenew?"قبول التجديد المبكر":isExpiredRenew?"قبول التجديد":"قبول الاشتراك"}</Button>
                <Button type="button" disabled={review.isPending||!(note[r.id]??"").trim()} variant="destructive" onClick={()=>{if(window.confirm("هل أنت متأكد من رفض هذا الطلب؟ سيتم إرسال سبب الرفض للتاجر."))review.mutate({id:r.id,status:"rejected"});}}><XCircle className="ms-1 size-4"/> رفض الطلب</Button>
              </div>
              {!r.proof_path&&<p className="text-xs text-destructive">لا يمكن اعتماد الطلب لعدم وجود إثبات تحويل مرفق.</p>}
            </>}
            {r.admin_note&&r.status!=="pending"&&<p className="text-xs text-muted-foreground">ملاحظة القرار: {r.admin_note}</p>}
            {r.status!=="pending"&&(r.proof_path||r.transfer_from||r.is_bank_transfer||r.merchant_note||r.payment_method_id||r.payment_method_name_snapshot||r.payment_method_type_snapshot||r.payment_account_snapshot||r.payment_instructions_snapshot)&&<Button type="button" variant="outline" className="w-full" disabled={cleanupReviewed.isPending} onClick={()=>cleanupReviewed.mutate(r.id)}>إعادة محاولة حذف بيانات الدفع</Button>}
          </Card>;
        })}
      </div>
    }

    {filter!=="expired" && accumulatedRequests.length < requests.data.count && <ScrollSentinel rearmKey={accumulatedRequests.length} disabled={requests.isFetching} onLoadMore={() => { if (!requests.isFetching && accumulatedRequests.length >= (requestPage + 1) * 20) setRequestPage((value) => value + 1); }} /> }
  </div>;
}
