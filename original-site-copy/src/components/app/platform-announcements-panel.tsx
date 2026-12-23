import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Megaphone, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Card, EmptyState } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getPlatformAnnouncementWhatsAppProgress, sendPlatformAnnouncement } from "@/lib/push.functions";

const db = supabase as any;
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

export function PlatformAnnouncementsPanel() {
  const [announcementTitle, setAnnouncementTitle] = useState("");
  const [announcementBody, setAnnouncementBody] = useState("");
  const [announcementRequestId, setAnnouncementRequestId] = useState<string | null>(null);
  useEffect(() => {
    const draft = readPlatformAnnouncementDraft();
    if (!draft) return;
    setAnnouncementRequestId(draft.requestId);
    setAnnouncementTitle(draft.title);
    setAnnouncementBody(draft.body);
  }, []);

  const sendAnnouncement = useServerFn(sendPlatformAnnouncement);
  const qc = useQueryClient();
  const campaigns = useQuery({
    queryKey: ["platform-owner-announcement-campaigns"],
    queryFn: async () => {
      const { data, error } = await db.from("platform_announcements")
        .select("id,title,body,recipient_count,created_at")
        .order("created_at", { ascending: false })
        .limit(1);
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

  const getWhatsAppProgress = useServerFn(getPlatformAnnouncementWhatsAppProgress);
  const latestCampaign = campaigns.data?.[0] as {
    id: string;
    title: string;
    body: string;
    recipient_count: number;
    created_at: string;
  } | undefined;

  const whatsappProgress = useQuery({
    queryKey: ["platform-announcement-whatsapp-progress", latestCampaign?.id],
    enabled: Boolean(latestCampaign?.id),
    queryFn: () => getWhatsAppProgress({ data: { announcementId: latestCampaign!.id } }),
    // While messages are still going out, refresh so the owner sees it moving.
    refetchInterval: (query) => {
      const data = query.state.data as { remaining?: number } | undefined;
      return data && (data.remaining ?? 0) > 0 ? 30_000 : false;
    },
  });

  return (
    <div className="space-y-4" dir="rtl">
      <Card className="space-y-4 p-4">
        <div className="flex items-center gap-2">
          <Megaphone className="size-5 text-primary" />
          <div>
            <h2 className="font-bold">إرسال إعلان للتجار النشطين</h2>
            <p className="text-xs text-muted-foreground">رسالة داخل سجل الإشعارات، مع إرسال Push إلى أجهزة مالكي الأنشطة النشطة التي فعّلت الإشعارات.</p>
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="platform-announcement-title">عنوان الإعلان</label>
          <Input
            id="platform-announcement-title"
            value={announcementTitle}
            maxLength={160}
            disabled={sendCampaign.isPending}
            onChange={(event) => {
              setAnnouncementTitle(event.target.value);
              setAnnouncementRequestId(null);
              clearPlatformAnnouncementDraft();
            }}
            placeholder="مثال: تحديث جديد في NET LITE"
          />
          <p className="text-end text-[11px] text-muted-foreground">{announcementTitle.length}/160</p>
        </div>
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="platform-announcement-body">نص الإعلان</label>
          <Textarea
            id="platform-announcement-body"
            value={announcementBody}
            maxLength={3000}
            rows={5}
            disabled={sendCampaign.isPending}
            onChange={(event) => {
              setAnnouncementBody(event.target.value);
              setAnnouncementRequestId(null);
              clearPlatformAnnouncementDraft();
            }}
            placeholder="اكتب الرسالة التي تريد إظهارها للتجار..."
          />
          <p className="text-end text-[11px] text-muted-foreground">{announcementBody.length}/3000</p>
        </div>
        <div className="rounded-lg bg-muted/60 p-3 text-xs leading-5 text-muted-foreground">
          يصل الإعلان إلى مالكي الأنشطة النشطة فقط: يُحفظ في سجل الإشعارات ويُرسل كإشعار منبثق للأجهزة المسجلة والمفعّلة. الأجهزة التي لا تملك اشتراك Push نشطًا لن تستقبل إشعارًا منبثقًا. يُرسل الإعلان كذلك على واتساب لكل نشاط على رقمه، برسالة كل ٢٠ ثانية حتى لا يتوقف رقم المنصة، وبحد أقصى ٢٠٠ رسالة كل ٢٤ ساعة. لا يتم استهداف حساب مالك المنصة أو الأنشطة الموقوفة.
        </div>
        <div className="flex justify-end">
          <Button
            disabled={sendCampaign.isPending || announcementTitle.trim().length < 3 || announcementBody.trim().length < 5}
            onClick={() => {
              if (window.confirm("تأكيد إرسال الإعلان إلى جميع مالكي الأنشطة النشطة؟ لا يمكن التراجع عن الإرسال.")) sendCampaign.mutate();
            }}
          >
            <Send className="ms-2 size-4" />
            {sendCampaign.isPending ? "جارٍ الإرسال..." : "إرسال الإعلان"}
          </Button>
        </div>
      </Card>

      {latestCampaign ? (
        <Card className="space-y-2 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold">تقدّم إرسال الواتساب</h2>
            <Button
              variant="outline"
              size="sm"
              disabled={whatsappProgress.isFetching}
              onClick={() => void whatsappProgress.refetch()}
            >
              <RefreshCw className={`ms-2 size-4 ${whatsappProgress.isFetching ? "animate-spin" : ""}`} />
              تحديث
            </Button>
          </div>
          {whatsappProgress.error ? (
            <p className="text-xs text-destructive">تعذر تحميل تقدّم الإرسال. حاول التحديث.</p>
          ) : !whatsappProgress.data ? (
            <p className="text-xs text-muted-foreground">جارٍ حساب التقدّم...</p>
          ) : (
            <div className="space-y-2 text-sm">
              <p>
                تم إرسال <span className="font-bold">{whatsappProgress.data.sent.toLocaleString("ar-EG-u-nu-latn")}</span> من{" "}
                <span className="font-bold">{whatsappProgress.data.recipients.toLocaleString("ar-EG-u-nu-latn")}</span> نشاط
                {" · "}
                فشل <span className="font-bold">{whatsappProgress.data.failed.toLocaleString("ar-EG-u-nu-latn")}</span>
                {" · "}
                متبقٍ <span className="font-bold">{whatsappProgress.data.remaining.toLocaleString("ar-EG-u-nu-latn")}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                رسالة كل {whatsappProgress.data.gapSeconds} ثانية، وبحد أقصى {whatsappProgress.data.dailyCap} رسالة كل ٢٤ ساعة.
                {whatsappProgress.data.remaining > 0 && whatsappProgress.data.sent + whatsappProgress.data.failed >= whatsappProgress.data.dailyCap
                  ? " توقف الإرسال لأن الحد اليومي انتهى؛ الباقي يتم غدًا تلقائيًا."
                  : whatsappProgress.data.remaining > 0
                    ? " الإرسال مستمر في الخلفية."
                    : " اكتمل الإرسال."}
              </p>
            </div>
          )}
        </Card>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-bold">آخر إعلان تم إرساله</h2>
        {campaigns.isLoading ? (
          <p className="text-xs text-muted-foreground">جارٍ تحميل آخر إعلان...</p>
        ) : campaigns.error ? (
          <p className="text-xs text-destructive">تعذر تحميل آخر إعلان تم إرساله.</p>
        ) : !latestCampaign ? (
          <EmptyState title="لا توجد إعلانات مرسلة" hint="سيظهر هنا أحدث إعلان بعد إرساله للتجار النشطين." />
        ) : (
          <Card className="space-y-2 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="font-semibold">{latestCampaign.title}</h3>
              <span className="text-xs text-muted-foreground">{new Date(latestCampaign.created_at).toLocaleString("ar-EG-u-nu-latn")}</span>
            </div>
            <p className="whitespace-pre-wrap text-sm leading-6">{latestCampaign.body}</p>
            <p className="text-xs text-muted-foreground">عدد المستلمين: {latestCampaign.recipient_count.toLocaleString("ar-EG-u-nu-latn")}</p>
          </Card>
        )}
      </section>
    </div>
  );
}
