import { useEffect, useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Bell, CheckCheck, ChevronLeft, ChevronRight, RefreshCw, Send, Megaphone } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, EmptyState, ErrorBox, Loading } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { sendPlatformAnnouncement } from "@/lib/push.functions";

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
  platform_announcement: "إعلان المنصة للتجار",
  problem_report: "بلاغات الدعم",
  subscription_status: "حالة الاشتراك",
  subscription_reminder: "تذكير الاشتراك",
  whatsapp_status: "حالة واتساب",
};

const PLATFORM_ANNOUNCEMENT_DRAFT_KEY = "net-lite-platform-announcement-draft";

type PlatformAnnouncementDraft = {
  requestId: string;
  title: string;
  body: string;
};

function readPlatformAnnouncementDraft(): PlatformAnnouncementDraft | null {
  try {
    const saved = window.sessionStorage.getItem(PLATFORM_ANNOUNCEMENT_DRAFT_KEY);
    if (!saved) return null;
    const draft = JSON.parse(saved) as Partial<PlatformAnnouncementDraft>;
    if (
      typeof draft.requestId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draft.requestId) &&
      typeof draft.title === "string" &&
      typeof draft.body === "string"
    ) {
      return draft as PlatformAnnouncementDraft;
    }
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }

  clearPlatformAnnouncementDraft();
  return null;
}

function savePlatformAnnouncementDraft(draft: PlatformAnnouncementDraft): boolean {
  try {
    window.sessionStorage.setItem(PLATFORM_ANNOUNCEMENT_DRAFT_KEY, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

function clearPlatformAnnouncementDraft(): void {
  try {
    window.sessionStorage.removeItem(PLATFORM_ANNOUNCEMENT_DRAFT_KEY);
  } catch {
    // A failed cleanup must not turn a successful server response into a client error.
  }
}

function PlatformAnnouncements() {
  const [page,setPage] = useState(0);
  const [filter,setFilter] = useState<ReadFilter>("all");
  const [announcementTitle,setAnnouncementTitle] = useState("");
  const [announcementBody,setAnnouncementBody] = useState("");
  const [announcementRequestId,setAnnouncementRequestId] = useState<string | null>(null);
  useEffect(() => {
    const draft = readPlatformAnnouncementDraft();
    if (!draft) return;
    setAnnouncementRequestId(draft.requestId);
    setAnnouncementTitle(draft.title);
    setAnnouncementBody(draft.body);
  }, []);
  const sendAnnouncement = useServerFn(sendPlatformAnnouncement);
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
  const campaigns = useQuery({
    queryKey: ["platform-owner-announcement-campaigns"],
    queryFn: async () => {
      const { data, error } = await db.from("platform_announcements")
        .select("id,title,body,recipient_count,created_at")
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      return data ?? [];
    },
  });
  const sendCampaign = useMutation({
    mutationFn: async () => {
      const requestId = announcementRequestId ?? crypto.randomUUID();
      const draft = { title: announcementTitle.trim(), body: announcementBody.trim(), requestId };
      // Persist the exact payload before sending so a reload after a lost
      // response can safely retry the same database request.
      if (!savePlatformAnnouncementDraft(draft)) {
        throw new Error("تعذر حفظ مسودة الإعلان في تخزين الجلسة؛ لم يتم إرسال الإعلان. راجع إعدادات المتصفح وحاول مرة أخرى.");
      }
      if (!announcementRequestId) setAnnouncementRequestId(requestId);
      return sendAnnouncement({ data: draft });
    },
    onSuccess: async (result) => {
      const deliveryDetails = result.pushPendingRecipients
        ? `تمت جدولة إشعارات الموبايل لـ ${result.pushPendingRecipients.toLocaleString("ar-EG-u-nu-latn")} نشاط، وسيتم إرسالها تلقائيًا في الخلفية.`
        : "لا توجد إشعارات جديدة تحتاج إلى جدولة.";
      if (result.created) {
        toast.success(`تم حفظ الإعلان لـ ${result.recipientCount.toLocaleString("ar-EG-u-nu-latn")} نشاط نشط. ${deliveryDetails}`);
      } else {
        toast.info("الإعلان ده كان اتسجل بالفعل؛ رجعنا نفس نتيجة الإرسال من غير إنشاء حملة أو إشعارات مكررة.");
      }
      setAnnouncementRequestId(null);
      clearPlatformAnnouncementDraft();
      setAnnouncementTitle("");
      setAnnouncementBody("");
      await qc.invalidateQueries({ queryKey: ["platform-owner-announcement-campaigns"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر إرسال الإعلان. يمكنك إعادة المحاولة بأمان."),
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
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex gap-2"><Button size="sm" variant={filter==="all"?"default":"outline"} onClick={()=>{setFilter("all");setPage(0)}}>الكل</Button><Button size="sm" variant={filter==="unread"?"default":"outline"} onClick={()=>{setFilter("unread");setPage(0)}}>غير مقروء</Button><Button size="sm" variant={filter==="read"?"default":"outline"} onClick={()=>{setFilter("read");setPage(0)}}>مقروء</Button></div><span className="text-xs text-muted-foreground">عدد النتائج: {result.count.toLocaleString("ar-EG-u-nu-latn")}</span></div>
    {!result.rows.length ? <EmptyState title="لا توجد إشعارات هنا" hint="ستظهر هنا إشعارات إدارة المنصة المرسلة إلى حساب المالك."/> : <div className="space-y-3">
      {result.rows.map((row:any)=><Card key={row.id} className={`space-y-3 p-4 ${row.read_at?"opacity-80":"border-primary/40"}`}>
        <div className="flex items-start gap-3"><span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Bell className="size-5"/></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">{row.title}</h2>{!row.read_at&&<span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">جديد</span>}</div><p className="mt-1 text-xs text-muted-foreground">{categoryLabels[row.category]??row.category} · {new Date(row.created_at).toLocaleString("ar-EG-u-nu-latn")}</p></div></div>
        <p className="whitespace-pre-wrap text-sm leading-6">{row.body}</p>
        {!row.read_at&&<div className="flex justify-end"><Button size="sm" variant="outline" disabled={markRead.isPending} onClick={()=>markRead.mutate(row.id)}>تعليم كمقروء</Button></div>}
      </Card>)}
      <div className="flex items-center justify-between rounded-xl border p-3 text-sm"><Button size="sm" variant="outline" disabled={page===0} onClick={()=>setPage(v=>Math.max(0,v-1))}><ChevronRight className="ms-1 size-4"/> السابق</Button><span className="text-muted-foreground">صفحة {page+1} من {pages}</span><Button size="sm" variant="outline" disabled={page+1>=pages} onClick={()=>setPage(v=>Math.min(pages-1,v+1))}>التالي <ChevronLeft className="me-1 size-4"/></Button></div>
    </div>}
    <Card className="space-y-4 p-4">
      <div className="flex items-center gap-2"><Megaphone className="size-5 text-primary" /><div><h2 className="font-bold">إرسال إعلان للتجار النشطين</h2><p className="text-xs text-muted-foreground">رسالة داخل سجل الإشعارات، مع إرسال Push إلى أجهزة مالكي الأنشطة النشطة التي فعّلت الإشعارات.</p></div></div>
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="platform-announcement-title">عنوان الإعلان</label>
        <Input id="platform-announcement-title" value={announcementTitle} maxLength={160} disabled={sendCampaign.isPending} onChange={event => {
          setAnnouncementTitle(event.target.value);
          setAnnouncementRequestId(null);
          clearPlatformAnnouncementDraft();
        }} placeholder="مثال: تحديث جديد في NET LITE" />
        <p className="text-end text-[11px] text-muted-foreground">{announcementTitle.length}/160</p>
      </div>
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="platform-announcement-body">نص الإعلان</label>
        <Textarea id="platform-announcement-body" value={announcementBody} maxLength={3000} rows={5} disabled={sendCampaign.isPending} onChange={event => {
          setAnnouncementBody(event.target.value);
          setAnnouncementRequestId(null);
          clearPlatformAnnouncementDraft();
        }} placeholder="اكتب الرسالة التي تريد إظهارها للتجار..." />
        <p className="text-end text-[11px] text-muted-foreground">{announcementBody.length}/3000</p>
      </div>
      <div className="rounded-lg bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">يصل الإعلان إلى مالكي الأنشطة النشطة فقط: يُحفظ في سجل الإشعارات ويُرسل كإشعار منبثق للأجهزة المسجلة والمفعّلة. الأجهزة التي لا تملك اشتراك Push نشطًا لن تستقبل إشعارًا منبثقًا. لا يتم إرسال واتساب أو بريد إلكتروني، ولا يتم استهداف حساب مالك المنصة أو الأنشطة الموقوفة.</div>
      <div className="flex justify-end">
        <Button disabled={sendCampaign.isPending || announcementTitle.trim().length < 3 || announcementBody.trim().length < 5} onClick={() => {
          if (window.confirm("تأكيد إرسال الإعلان إلى جميع مالكي الأنشطة النشطة؟ لا يمكن التراجع عن الإرسال.")) sendCampaign.mutate();
        }}>
          <Send className="ms-2 size-4" />{sendCampaign.isPending ? "جارٍ الإرسال..." : "إرسال الإعلان"}
        </Button>
      </div>
    </Card>
    <section className="space-y-3">
      <h2 className="text-lg font-bold">سجل الإعلانات المرسلة</h2>
      {campaigns.isLoading ? <p className="text-xs text-muted-foreground">جارٍ تحميل سجل الإعلانات...</p> : campaigns.error ? <p className="text-xs text-destructive">تعذر تحميل سجل الإعلانات.</p> : !campaigns.data?.length ? <EmptyState title="لا توجد إعلانات مرسلة" hint="ستظهر هنا الحملات التي يرسلها مالك المنصة." /> : campaigns.data.map((campaign: any) => (
        <Card key={campaign.id} className="space-y-2 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-semibold">{campaign.title}</h3><span className="text-xs text-muted-foreground">{new Date(campaign.created_at).toLocaleString("ar-EG-u-nu-latn")}</span></div>
          <p className="whitespace-pre-wrap text-sm leading-6">{campaign.body}</p>
          <p className="text-xs text-muted-foreground">عدد المستلمين: {campaign.recipient_count.toLocaleString("ar-EG-u-nu-latn")}</p>
        </Card>
      ))}
    </section>
  </div>;
}
