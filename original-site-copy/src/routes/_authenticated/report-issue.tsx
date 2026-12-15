import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bug, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { notifyOwnerOfIssueReport } from "@/lib/push.functions";

export const Route = createFileRoute("/_authenticated/report-issue")({
  head: () => ({ meta: [{ title: "الإبلاغ عن مشكلة | Net Lite" }] }),
  component: ReportIssue,
});

function ReportIssue() {
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const submit = useMutation({
    mutationFn: async () => {
      if (description.trim().length < 5) throw new Error("اكتب وصف المشكلة بالتفصيل.");
      if (location.trim().length < 2) throw new Error("حدد مكان ظهور المشكلة داخل الموقع.");
      const { data: reportId, error } = await (supabase as any).rpc("submit_merchant_issue_report", {
        p_description: description.trim(),
        p_location: location.trim(),
      });
      if (error) throw error;
      if (!reportId) throw new Error("لم يتم تأكيد استلام البلاغ من الخادم.");
      if (reportId) {
        try { await notifyOwnerOfIssueReport({ data: { reportId } }); }
        catch (notificationError) { console.warn("Could not notify platform owner about issue report", notificationError); }
      }
    },
    onSuccess: () => {
      toast.success("تم تسجيل بلاغ اليوم بنجاح. تقدر ترسل بلاغ جديد بعد الساعة 12:00 صباحًا.");
      setDescription("");
      setLocation("");
    },
    onError: (error) => {
      const message = error instanceof Error
        ? error.message
        : typeof error === "object" && error !== null && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";
      if (message.includes("بلاغ واحد فقط") || message.includes("بلاغ اليوم")) {
        toast.info("تم إرسال بلاغ اليوم بالفعل. تقدر ترسل بلاغ جديد بعد الساعة 12:00 صباحًا.");
        return;
      }
      toast.error(message || "تعذر إرسال البلاغ. حاول مرة أخرى.");
    },
  });

  return <div className="mx-auto max-w-2xl space-y-5" dir="rtl">
    <div className="flex items-center gap-3">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Bug className="size-6"/></span>
      <div><h1 className="text-2xl font-bold">الإبلاغ عن مشكلة</h1><p className="mt-1 text-sm text-muted-foreground">اكتب المشكلة وحدد مكان ظهورها، وسيصل البلاغ مباشرة إلى إدارة المنصة.</p></div>
    </div>
    <Card className="space-y-4 p-4 sm:p-6">
      <div className="space-y-2">
        <Label htmlFor="issue-description">ما هي المشكلة؟</Label>
        <Textarea id="issue-description" rows={5} maxLength={5000} value={description} onChange={e=>setDescription(e.target.value)} placeholder="اشرح المشكلة التي واجهتك..." />
      </div>
      <div className="space-y-2">
        <Label htmlFor="issue-location">مكان المشكلة بالتحديد</Label>
        <Textarea id="issue-location" rows={3} maxLength={500} value={location} onChange={e=>setLocation(e.target.value)} placeholder="مثال: قسم العملاء ← إضافة عميل جديد ← عند حفظ البيانات..." />
      </div>
      <Button className="w-full" disabled={submit.isPending || !description.trim() || !location.trim()} onClick={()=>submit.mutate()}>
        <Send className="ms-2 size-4"/>{submit.isPending ? "جارٍ إرسال البلاغ..." : "إرسال البلاغ للإدارة"}
      </Button>
    </Card>
  </div>;
}
