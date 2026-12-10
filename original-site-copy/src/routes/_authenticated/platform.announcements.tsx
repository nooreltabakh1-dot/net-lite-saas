import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Bell, CheckCheck, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, EmptyState, ErrorBox, Loading } from "@/components/app/common";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/platform/announcements")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "إشعارات المالك | إدارة المنصة" }] }),
  component: PlatformAnnouncements,
});

const db = supabase as any;
const PAGE_SIZE = 20;
type ReadFilter = "all" | "unread" | "read";
const categoryLabels: Record<string,string> = {
  merchant_application: "طلبات انضمام التجار",
  subscription_request: "طلبات الاشتراك",
  capacity_request: "طلبات زيادة السعة",
  payment_proof: "إثباتات الدفع",
  problem_report: "بلاغات الدعم",
  subscription_status: "حالة الاشتراك",
  subscription_reminder: "تذكير الاشتراك",
  whatsapp_status: "حالة واتساب",
};

function PlatformAnnouncements() {
  const [page,setPage] = useState(0);
  const [filter,setFilter] = useState<ReadFilter>("all");
  const qc = useQueryClient();
  const queryKey = ["platform-owner-notifications",page,filter];
  const notifications = useQuery({
    queryKey,
    queryFn: async () => {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const userId = authData.user?.id;
      if (!userId) throw new Error("يجب تسجيل الدخول مرة أخرى.");
      let query = db.from("user_notifications")
        .select("id,category,title,body,payload,read_at,created_at,expires_at", {count:"exact"})
        .eq("recipient_user_id",userId)
        .eq("audience","owner")
        .is("tenant_id",null)
        .order("created_at",{ascending:false});
      if (filter === "unread") query = query.is("read_at",null);
      if (filter === "read") query = query.not("read_at","is",null);
      const {data,error,count} = await query.range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1);
      if (error) throw error;
      return {rows:data??[],count:count??0};
    },
  });
  const markRead = useMutation({
    mutationFn: async (id:string) => {
      const {data:authData,error:authError} = await supabase.auth.getUser();
      if (authError) throw authError;
      const userId = authData.user?.id;
      if (!userId) throw new Error("انتهت الجلسة؛ سجّل الدخول مرة أخرى.");
      const {data,error} = await db.from("user_notifications")
        .update({read_at:new Date().toISOString()})
        .eq("id",id).eq("recipient_user_id",userId).eq("audience","owner").is("tenant_id",null)
        .is("read_at",null).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("الإشعار تمت قراءته بالفعل أو لم يعد متاحًا.");
    },
    onSuccess: async () => { await qc.invalidateQueries({queryKey:["platform-owner-notifications"]}); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث الإشعار"),
  });
  const markAllRead = useMutation({
    mutationFn: async () => {
      const {data:authData,error:authError} = await supabase.auth.getUser();
      if (authError) throw authError;
      const userId = authData.user?.id;
      if (!userId) throw new Error("انتهت الجلسة؛ سجّل الدخول مرة أخرى.");
      const {error} = await db.from("user_notifications").update({read_at:new Date().toISOString()})
        .eq("recipient_user_id",userId).eq("audience","owner").is("tenant_id",null).is("read_at",null);
      if (error) throw error;
    },
    onSuccess: async () => { toast.success("تم تعليم إشعارات المالك كمقروءة"); await qc.invalidateQueries({queryKey:["platform-owner-notifications"]}); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث الإشعارات"),
  });
  if (notifications.isLoading) return <Loading label="جارٍ تحميل إشعارات المالك..." />;
  if (notifications.error) return <ErrorBox error={notifications.error} onRetry={()=>void notifications.refetch()} />;
  const result = notifications.data;
  const pages = Math.max(1,Math.ceil(result.count/PAGE_SIZE));
  return <div className="space-y-5" dir="rtl">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3"/> الرئيسية</Link><h1 className="text-2xl font-bold">الإشعارات والإعلانات</h1><p className="mt-1 text-sm text-muted-foreground">صندوق إشعارات حساب مالك المنصة فقط. لا يتم عرض إشعارات التجار أو بياناتهم هنا.</p></div>
      <div className="flex gap-2"><Button variant="outline" size="icon" onClick={()=>void notifications.refetch()} aria-label="تحديث"><RefreshCw className="size-4"/></Button><Button variant="outline" size="sm" disabled={markAllRead.isPending} onClick={()=>markAllRead.mutate()}><CheckCheck className="ms-1 size-4"/> تعليم الكل كمقروء</Button></div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex gap-2"><Button size="sm" variant={filter==="all"?"default":"outline"} onClick={()=>{setFilter("all");setPage(0)}}>الكل</Button><Button size="sm" variant={filter==="unread"?"default":"outline"} onClick={()=>{setFilter("unread");setPage(0)}}>غير مقروء</Button><Button size="sm" variant={filter==="read"?"default":"outline"} onClick={()=>{setFilter("read");setPage(0)}}>مقروء</Button></div><span className="text-xs text-muted-foreground">عدد النتائج: {result.count.toLocaleString("ar-EG")}</span></div>
    {!result.rows.length ? <EmptyState title="لا توجد إشعارات هنا" hint="ستظهر هنا إشعارات إدارة المنصة المرسلة إلى حساب المالك."/> : <div className="space-y-3">
      {result.rows.map((row:any)=><Card key={row.id} className={`space-y-3 p-4 ${row.read_at?"opacity-80":"border-primary/40"}`}>
        <div className="flex items-start gap-3"><span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Bell className="size-5"/></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">{row.title}</h2>{!row.read_at&&<span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">جديد</span>}</div><p className="mt-1 text-xs text-muted-foreground">{categoryLabels[row.category]??row.category} · {new Date(row.created_at).toLocaleString("ar-EG")}</p></div></div>
        <p className="whitespace-pre-wrap text-sm leading-6">{row.body}</p>
        {!row.read_at&&<div className="flex justify-end"><Button size="sm" variant="outline" disabled={markRead.isPending} onClick={()=>markRead.mutate(row.id)}>تعليم كمقروء</Button></div>}
      </Card>)}
      <div className="flex items-center justify-between rounded-xl border p-3 text-sm"><Button size="sm" variant="outline" disabled={page===0} onClick={()=>setPage(v=>Math.max(0,v-1))}><ChevronRight className="ms-1 size-4"/> السابق</Button><span className="text-muted-foreground">صفحة {page+1} من {pages}</span><Button size="sm" variant="outline" disabled={page+1>=pages} onClick={()=>setPage(v=>Math.min(pages-1,v+1))}>التالي <ChevronLeft className="me-1 size-4"/></Button></div>
    </div>}
    <Card className="border-dashed p-4"><p className="text-sm font-semibold">إعلانات المنصة الجماعية</p><p className="mt-1 text-xs leading-5 text-muted-foreground">إنشاء إعلان وإرساله لجميع التجار غير مفعّل حاليًا؛ قاعدة البيانات لا تحتوي على نظام حملات أو سجل إرسال. لن يظهر زر إرسال قبل تجهيز Backend وصلاحياته وسجل تدقيق يمنع الإرسال المكرر أو غير المقصود.</p></Card>
  </div>;
}
