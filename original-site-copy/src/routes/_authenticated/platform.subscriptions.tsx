import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, CreditCard, RefreshCw, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformExcludedTenantIds, isPlatformOwner } from "@/lib/platform-access";
import { formatDate } from "@/lib/rules";
import { Card, EmptyState, ErrorBox, Loading, Pill, SearchBox, Segmented } from "@/components/app/common";
import { useAccumulatedPages } from "@/components/app/show-more";
import { Button } from "@/components/ui/button";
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
async function deleteReviewedSubscriptionRequest(id:string, proofPath:string|null) {
  // An approved request must have a durable revenue entry before its request
  // and payment proof can be removed. Keep both intact if the ledger is missing.
  const {data:requestRow,error:requestError}=await db.from("platform_subscription_requests")
    .select("status").eq("id",id).maybeSingle();
  if(requestError) throw requestError;
  if(!requestRow) throw new Error("طلب الاشتراك غير موجود؛ لم يتم حذف أي ملف.");
  if(requestRow.status==="approved") {
    const {data:revenueEntry,error:revenueError}=await db.from("platform_revenue_entries")
      .select("id").eq("source_request_id",id).maybeSingle();
    if(revenueError) throw revenueError;
    if(!revenueEntry) throw new Error("لم يتم العثور على سجل الإيراد الدائم لهذا الطلب؛ تم الاحتفاظ بالطلب وإثبات الدفع لحين إصلاح التسجيل.");
  }

  // Remove the proof only after the financial record has been verified.
  if(proofPath) {
    const {error:removeError}=await supabase.storage.from("platform-subscription-proofs").remove([proofPath]);
    if(removeError) throw new Error("تعذر حذف ملف إثبات الدفع؛ بطاقة الطلب ما زالت موجودة ويمكن إعادة المحاولة.");
  }

  const {data:deletedRow,error:deleteError}=await db.from("platform_subscription_requests")
    .delete().eq("id",id).in("status",["approved","rejected"]).select("id").maybeSingle();
  if(deleteError) throw deleteError;
  if(!deletedRow) throw new Error("لم يتم حذف بطاقة الطلب. تأكد من حالة الطلب وصلاحية المالك ثم أعد المحاولة.");
}



// One list for every request type; the card decides its own labels and actions
// from request_type. Expired subscriptions stay a separate list.
type RequestFilter = "all" | "expired";
const requestFilters: {id:RequestFilter;label:string}[] = [
  {id:"all",label:"طلب اشتراكات"},
  {id:"expired",label:"منتهي الاشتراكات"},
];

function PlatformSubscriptions() {
  const qc=useQueryClient();
  const [filter,setFilter]=useState<RequestFilter>("all");
  const [searchTerm,setSearchTerm]=useState("");
  const [note,setNote]=useState<Record<string,string>>({});
  const [requestPage,setRequestPage]=useState(0);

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

      // Reviewed cards are never shown: approval deletes the request, and a surviving
      // approved row must not look like a live request.
      let requestQuery=db.from("platform_subscription_requests").select("*",{count:"exact"}).order("created_at",{ascending:false}).eq("status","pending");
      for(const excludedId of excludedTenantIds) requestQuery=requestQuery.neq("tenant_id",excludedId);
      if(searchTerm){
        if(!matchedTenantIds?.length) requestQuery=requestQuery.eq("tenant_id","00000000-0000-0000-0000-000000000000");
        else requestQuery=requestQuery.in("tenant_id",matchedTenantIds);
      }

      // The pending count is the same number as the total count: one query answers both.
      const [pageResult,totalResult]=await Promise.all([
        requestQuery.range(requestPage*20,(requestPage+1)*20-1),
        (async()=>{
          let q=db.from("platform_subscription_requests").select("id",{count:"exact",head:true}).eq("status","pending");
          for(const id of excludedTenantIds) q=q.neq("tenant_id",id);
          return q;
        })(),
      ]);
      if(pageResult.error) throw pageResult.error;
      if(totalResult.error) throw totalResult.error;

      const rows=pageResult.data??[];
      const ids=[...new Set(rows.map((r:any)=>r.tenant_id))];
      const planIds=[...new Set(rows.map((r:any)=>r.plan_id).filter(Boolean))];
      const [tenantsResult,subsResult,customerCountRowsResult,methodsResult,plansResult]=await Promise.all([
        ids.length?db.from("tenants").select("id,name,slug").in("id",ids):Promise.resolve({data:[],error:null}),
        ids.length?db.from("platform_subscriptions").select("tenant_id,customer_limit,starts_at,ends_at,status").in("tenant_id",ids):Promise.resolve({data:[],error:null}),
        // One owner-only aggregate replaces one exact count per row: the same
        // exact numbers, without a request per merchant card.
        ids.length?(db as any).rpc("platform_tenant_customer_counts"):Promise.resolve({data:[],error:null}),
        rows.length?db.from("platform_payment_methods").select("id,name").in("id",[...new Set(rows.map((r:any)=>r.payment_method_id).filter(Boolean))]):Promise.resolve({data:[],error:null}),
        planIds.length?db.from("platform_plans").select("id,name,customer_limit,monthly_price").in("id",planIds):Promise.resolve({data:[],error:null}),
      ]);
      for(const result of [tenantsResult,subsResult,methodsResult,customerCountRowsResult,plansResult]) if(result.error) throw result.error;

      const tenantMap=new Map((tenantsResult.data??[]).map((x:any)=>[x.id,x]));
      const subscriptionMap=new Map((subsResult.data??[]).map((x:any)=>[x.tenant_id,x]));
      const customerCounts=new Map<string,number>((customerCountRowsResult.data??[]).map((row:any)=>[row.tenant_id as string,Number(row.customer_count??0)]));
      const methodMap=new Map((methodsResult.data??[]).map((x:any)=>[x.id,x.name]));
      const planMap=new Map((plansResult.data??[]).map((x:any)=>[x.id,x]));

      return {
        rows:rows.map((r:any)=>({
          ...r,
          tenant:tenantMap.get(r.tenant_id),
          subscription:subscriptionMap.get(r.tenant_id),
          customerCount:customerCounts.get(r.tenant_id)??0,
          paymentMethodName:r.payment_method_name_snapshot??methodMap.get(r.payment_method_id)??"بيانات غير متاحة",
          plan:planMap.get(r.plan_id)??null,
        })),
        count:pageResult.count??0,
        totalCount:totalResult.count??0,
        pendingCount:totalResult.count??0,
      };
    },
    staleTime: 15_000,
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
      const [tenantsResult,customerCountRowsResult]=await Promise.all([
        ids.length?db.from("tenants").select("id,name,slug").in("id",ids):Promise.resolve({data:[],error:null}),
        // Same exact counts as one query per merchant, in a single request.
        ids.length?(db as any).rpc("platform_tenant_customer_counts"):Promise.resolve({data:[],error:null}),
      ]);
      if(tenantsResult.error) throw tenantsResult.error;
      if(customerCountRowsResult.error) throw customerCountRowsResult.error;
      const tenantMap=new Map((tenantsResult.data??[]).map((row:any)=>[row.id,row]));
      const countMap=new Map<string,number>((customerCountRowsResult.data??[]).map((row:any)=>[row.tenant_id as string,Number(row.customer_count??0)]));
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
    staleTime: 30_000,
  });

  const orphans=useQuery({
    queryKey:["platform-subscription-request-orphans"],
    queryFn:async()=>{
      const {data,error}=await db.from("platform_subscription_requests")
        .select("id,status,created_at")
        .in("status",["approved","rejected"])
        .order("created_at",{ascending:false})
        .limit(50);
      if(error)throw error;
      return (data??[]) as {id:string;status:string;created_at:string}[];
    },
    staleTime:30_000,
  });

  const cleanupOrphans=useMutation({
    mutationFn:async()=>{
      const rows=orphans.data??[];
      let removed=0;
      const failures:string[]=[];
      for(const row of rows){
        const {data,error}=await db.from("platform_subscription_requests").select("proof_path").eq("id",row.id).maybeSingle();
        if(error){failures.push(error.message);continue;}
        try{await deleteReviewedSubscriptionRequest(row.id,data?.proof_path??null);removed++;}
        catch(cleanupError){failures.push(cleanupError instanceof Error?cleanupError.message:"تعذر حذف بطاقة الطلب");}
      }
      return {removed,failed:failures.length,firstFailure:failures[0]??null};
    },
    onSuccess:(result)=>{
      if(result.failed)toast.error(`تم حذف ${result.removed} بطاقة، وتعذر حذف ${result.failed}. ${result.firstFailure??""}`.trim());
      else toast.success("تم حذف بطاقات الطلبات المراجعة.");
      void orphans.refetch();
      void qc.invalidateQueries({queryKey:["platform-subscription-requests-redesign"]});
    },
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر حذف بطاقات الطلبات المراجعة"),
  });

  // Scheduled plan/term changes: the merchant pays when he requests the change and the
  // new plan starts when the current paid period ends. The owner approves here; the
  // approval only records the decision, the apply job starts the plan on its date. A
  // change that is never approved does not apply: the subscription follows its normal
  // expiry path and the card stays here for a decision.
  const scheduledChanges=useQuery({
    queryKey:["platform-scheduled-changes"],
    queryFn:async()=>{
      const {data,error}=await db.from("platform_subscription_changes")
        .select("*")
        .in("status",["pending","approved"])
        .order("created_at",{ascending:false});
      if(error)throw error;
      const rows=(data??[]) as any[];
      const tenantIds=[...new Set(rows.map((row)=>row.tenant_id))];
      const planIds=[...new Set(rows.flatMap((row)=>[row.target_plan_id,row.current_plan_id]).filter(Boolean))];
      const [tenantsResult,plansResult]=await Promise.all([
        tenantIds.length?db.from("tenants").select("id,name,slug").in("id",tenantIds):Promise.resolve({data:[],error:null}),
        planIds.length?db.from("platform_plans").select("id,name,customer_limit,monthly_price").in("id",planIds):Promise.resolve({data:[],error:null}),
      ]);
      if(tenantsResult.error)throw tenantsResult.error;
      if(plansResult.error)throw plansResult.error;
      const tenantMap=new Map((tenantsResult.data??[]).map((x:any)=>[x.id,x]));
      const planMap=new Map((plansResult.data??[]).map((x:any)=>[x.id,x]));
      return rows.map((row)=>({...row,tenant:tenantMap.get(row.tenant_id),targetPlan:planMap.get(row.target_plan_id),currentPlan:planMap.get(row.current_plan_id)}));
    },
    staleTime:30_000,
  });

  const reviewChange=useMutation({
    mutationFn:async({id,status}:{id:string;status:"approved"|"rejected"})=>{
      const decisionNote=(note[id]??"").trim();
      if(status==="rejected"&&!decisionNote)throw new Error("اكتب سبب رفض طلب التغيير قبل تأكيد الرفض.");
      const user=await supabase.auth.getUser();
      const {data,error}=await db.from("platform_subscription_changes")
        .update({status,admin_note:decisionNote,reviewed_by:user.data.user?.id??null,reviewed_at:new Date().toISOString()})
        .eq("id",id).eq("status","pending").select("id").maybeSingle();
      if(error)throw error;
      if(!data)throw new Error("الطلب لم يعد معلقًا. حدّث القائمة وحاول مرة أخرى.");
      return {status};
    },
    onSuccess:(result)=>{
      toast.success(result.status==="approved"?"تم اعتماد التغيير. هيتطبق تلقائيًا في تاريخ بداية الباقة الجديدة.":"تم رفض طلب التغيير.");
      void qc.invalidateQueries({queryKey:["platform-scheduled-changes"]});
    },
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر تسجيل قرار طلب التغيير"),
  });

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
      try{
        await deleteReviewedSubscriptionRequest(id,requestRow.proof_path??null);
        return {deleted:true,cleanupError:null as string|null};
      }catch(cleanupError){
        // The decision is already committed. A failed cleanup is reported as a
        // cleanup failure, never as a failed approval or a completed one.
        return {deleted:false,cleanupError:cleanupError instanceof Error?cleanupError.message:"تعذر حذف بطاقة الطلب"};
      }
    },
    onSuccess:(result,v)=>{
      if(result.deleted){
        toast.success(v.status==="approved"?"تم قبول الطلب وحذف بطاقة الطلب بالكامل.":"تم رفض الطلب وحذف بطاقة الطلب بالكامل.");
      }else{
        toast.warning(v.status==="approved"?"تم قبول الطلب، لكن تعذر حذف بطاقة الطلب. القرار محفوظ ويمكن إعادة محاولة الحذف.":"تم رفض الطلب، لكن تعذر حذف بطاقة الطلب. القرار محفوظ ويمكن إعادة محاولة الحذف.");
      }
      // The accumulated-page hook keeps earlier pages in local state. Reset to
      // the first page so a deleted reviewed request cannot remain as a stale card.
      setRequestPage(0);
      void qc.invalidateQueries({queryKey:["platform-subscription-requests-redesign"]});
      void qc.invalidateQueries({queryKey:["merchant-platform-subscription"]});
    },
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر مراجعة الطلب"),
  });

  const deleteReviewed=useMutation({
    mutationFn:async(id:string)=>{
      const {data,error}=await db.from("platform_subscription_requests")
        .select("proof_path,status").eq("id",id).maybeSingle();
      if(error)throw error;
      if(!data||!["approved","rejected"].includes(data.status))throw new Error("يمكن حذف بطاقة الطلب بعد تسجيل قرار الموافقة أو الرفض فقط.");
      await deleteReviewedSubscriptionRequest(id,data.proof_path??null);
    },
    onSuccess:()=>{
      toast.success("تم حذف بطاقة الطلب بالكامل.");
      void qc.invalidateQueries({queryKey:["platform-subscription-requests-redesign"]});
    },
    onError:e=>toast.error(e instanceof Error?e.message:"تعذر حذف بطاقة الطلب"),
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
      <h1 className="text-2xl font-bold">طلب اشتراك</h1>
      <p className="mt-1 text-sm text-muted-foreground">تابع طلبات الاشتراك والتجديد، وراجع التجار داخل مهلة الاحتفاظ بعد انتهاء اشتراكهم.</p>
    </div>

    {!!scheduledChanges.data?.length&&<Card className="space-y-3 p-3">
      <div>
        <h2 className="font-bold">تغييرات الباقة المجدولة</h2>
        <p className="mt-1 text-xs leading-6 text-muted-foreground">التاجر دفع قيمة الباقة الجديدة مقدمًا. الباقة الحالية شغالة لحد نهاية الفترة المدفوعة، والتغيير بيبدأ بعدها. الطلب اللي مش معتمد مش بيتطبق تلقائيًا.</p>
      </div>
      <div className="grid gap-3">
        {scheduledChanges.data.map((c:any)=>{
          const isPending=c.status==="pending";
          return <div key={c.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-bold"><Link to="/platform/tenants/$tenantId" params={{ tenantId: c.tenant_id }} className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{c.tenant?.name??"تاجر غير معروف"}</Link></h3>
                <p className="mt-1 break-all text-xs text-muted-foreground">{c.tenant?.slug??c.tenant_id}</p>
              </div>
              <Pill tone={isPending?"warning":"success"}>{isPending?"طلب تغيير قيد المراجعة":"معتمد — مستني تاريخه"}</Pill>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">الباقة الحالية</span><strong>{c.currentPlan?.name??"—"}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">الباقة الجديدة</span><strong>{c.targetPlan?.name??"—"}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">نوع الاشتراك الجديد</span><strong>{c.target_term==="annual"?"سنوي":"شهري"}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">الباقة الجديدة تبدأ في</span><strong>{date(c.effective_at)}</strong></div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">المبلغ المدفوع</span><strong>{money(Number(c.amount??0))}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">تم التحويل من</span><strong className="break-all">{c.transfer_from||"—"}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">تاريخ الطلب</span><strong>{date(c.created_at)}</strong></div>
            </div>
            <Button type="button" variant="outline" className="w-full" disabled={!c.proof_path} onClick={()=>void openProof(c.proof_path)}>عرض إثبات التحويل</Button>
            {isPending&&<>
              <Textarea value={note[c.id]??""} onChange={(event)=>setNote(prev=>({...prev,[c.id]:event.target.value}))} placeholder="سبب الرفض (مطلوب عند الرفض)" rows={2}/>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" disabled={reviewChange.isPending} onClick={()=>{const message=`هل تأكدت من التحويل؟ هيتم اعتماد التغيير، والباقة الجديدة تبدأ في ${date(c.effective_at)}.`;if(window.confirm(message))reviewChange.mutate({id:c.id,status:"approved"});}}><CheckCircle2 className="ms-1 size-4"/> اعتماد التغيير</Button>
                <Button type="button" disabled={reviewChange.isPending||!(note[c.id]??"").trim()} variant="destructive" onClick={()=>{if(window.confirm("هل أنت متأكد من رفض طلب التغيير؟"))reviewChange.mutate({id:c.id,status:"rejected"});}}><XCircle className="ms-1 size-4"/> رفض الطلب</Button>
              </div>
            </>}
            {c.admin_note&&<p className="text-xs text-muted-foreground">ملاحظة القرار: {c.admin_note}</p>}
          </div>;
        })}
      </div>
    </Card>}

    <SearchBox value={searchTerm} onChange={(value)=>{setSearchTerm(value);setRequestPage(0);}} placeholder="ابحث باسم التاجر أو رابط النشاط أو المعرّف"/>

    <p className="text-xs text-muted-foreground">
      إجمالي الطلبات: <strong className="text-foreground">{requests.data.totalCount}</strong>
      <span className="mx-2">•</span>
      الطلبات المنتظرة للمراجعة: <strong className="text-foreground">{requests.data.pendingCount}</strong>
      {searchTerm&&<><span className="mx-2">•</span>نتائج البحث في القسم الحالي: <strong className="text-foreground">{filter==="expired"?(expiredMerchants.data?.count??0):requests.data.count}</strong></>}
    </p>

    {!!orphans.data?.length&&<Card className="space-y-2 border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="font-semibold">طلبات تمت مراجعتها ولم تُحذف بطاقتها: {orphans.data.length}</p>
      <p className="text-xs leading-6 text-muted-foreground">القرار محفوظ في قاعدة البيانات ولا يظهر في القائمة. بطاقة الطلب بقيت لأن حذفها لم يكتمل، ويمكن إعادة المحاولة الآن.</p>
      <Button type="button" variant="outline" disabled={cleanupOrphans.isPending} onClick={()=>{if(window.confirm("سيتم حذف بطاقات الطلبات المراجعة نهائيًا. هل تريد المتابعة؟"))cleanupOrphans.mutate();}}>
        {cleanupOrphans.isPending?"جارٍ الحذف...":"إعادة محاولة حذف البطاقات المعلقة"}
      </Button>
    </Card>}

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
                <h3 className="font-bold"><Link to="/platform/tenants/$tenantId" params={{ tenantId: r.tenant_id }} className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{r.tenant?.name??"تاجر غير معروف"}</Link></h3>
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
          return <Card key={r.id} className="space-y-2 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-bold"><Link to="/platform/tenants/$tenantId" params={{ tenantId: r.tenant_id }} className="rounded-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{r.tenant?.name??"تاجر غير معروف"}</Link></h3>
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
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">الباقة</span><strong>{r.plan?.name??"باقة قديمة"}</strong></div>
              <div className="rounded-lg bg-muted/60 p-2"><span className="block text-xs text-muted-foreground">المدة</span><strong>{r.term==="annual"?"سنوي · 12 شهر + شهر زيادة":"شهري"}</strong></div>
            </div>

            <p className="text-xs text-muted-foreground">
              الاشتراك: <strong className="text-foreground">{isActive?"نشط":r.subscription?.status==="expired"?"منتهي":r.subscription?.status==="free"?"مجاني":"غير مسجل"}</strong>
              <span className="mx-1">•</span> البداية: {date(r.subscription?.starts_at)}
              <span className="mx-1">•</span> الانتهاء: {date(r.subscription?.ends_at)}
            </p>

            {(r.payment_account_snapshot||r.payment_instructions_snapshot||r.transfer_from||r.is_bank_transfer)&&<div className="rounded-lg bg-muted/50 p-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold">بيانات الدفع</span>
                {r.payment_account_snapshot&&<span dir="ltr">{r.payment_account_snapshot}</span>}
                <span>التحويل من: {r.is_bank_transfer?"تحويل بنكي":r.transfer_from||"—"}</span>
              </div>
              {r.payment_instructions_snapshot&&<p className="mt-1 whitespace-pre-wrap text-muted-foreground">{r.payment_instructions_snapshot}</p>}
            </div>}
            <p className="text-xs text-muted-foreground">تاريخ الطلب: <strong className="text-foreground">{date(r.created_at)}</strong></p>
            {r.merchant_note&&<p className="rounded-lg bg-muted/60 p-2 text-xs">ملاحظة التاجر: {r.merchant_note}</p>}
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
            {r.status!=="pending"&&<Button type="button" variant="outline" className="w-full" disabled={deleteReviewed.isPending} onClick={()=>{if(window.confirm("سيتم حذف بطاقة الطلب بالكامل نهائيًا. هل تريد المتابعة؟"))deleteReviewed.mutate(r.id);}}>إعادة محاولة حذف بطاقة الطلب بالكامل</Button>}
          </Card>;
        })}
      </div>
    }

    {filter!=="expired" && accumulatedRequests.length < requests.data.count && <ScrollSentinel rearmKey={accumulatedRequests.length} disabled={requests.isFetching} onLoadMore={() => { if (!requests.isFetching && accumulatedRequests.length >= (requestPage + 1) * 20) setRequestPage((value) => value + 1); }} /> }
  </div>;
}
