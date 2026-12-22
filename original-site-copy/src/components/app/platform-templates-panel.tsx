/**
 * Owner settings → "القوالب".
 *
 * Every WhatsApp message the platform sends, its allowed variables, an
 * editable body with save, a preview of the rendered text, and a restore to the
 * original default.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Eye, Loader2, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loading, Pill } from "@/components/app/common";
import {
  getPlatformWhatsAppOverview,
  previewPlatformWhatsAppTemplate,
  resetPlatformWhatsAppTemplate,
  savePlatformWhatsAppTemplate,
} from "@/lib/platform-whatsapp.functions";

type TemplateRow = {
  key: string;
  title: string;
  audience: string;
  description: string;
  variables: string[];
  defaultBody: string;
  body: string;
  customized: boolean;
};

function TemplateCard({ template, onSaved }: { template: TemplateRow; onSaved: () => Promise<void> }) {
  const saveFn = useServerFn(savePlatformWhatsAppTemplate);
  const resetFn = useServerFn(resetPlatformWhatsAppTemplate);
  const previewFn = useServerFn(previewPlatformWhatsAppTemplate);
  const [body, setBody] = useState(template.body);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");

  useEffect(() => { setBody(template.body); setPreview(""); setError(""); }, [template.body]);

  const save = useMutation({
    mutationFn: () => saveFn({ data: { key: template.key, body } }),
    onSuccess: async (result) => {
      toast.success(result?.reset ? "تمت استعادة القالب الأصلي" : "تم حفظ القالب");
      setError("");
      await onSaved();
    },
    onError: (saveError) => {
      const message = saveError instanceof Error ? saveError.message : "تعذر حفظ القالب";
      setError(message);
      toast.error(message);
    },
  });

  const reset = useMutation({
    mutationFn: () => resetFn({ data: { key: template.key } }),
    onSuccess: async () => {
      toast.success("تمت استعادة القالب الأصلي");
      setError("");
      await onSaved();
    },
    onError: (resetError) => toast.error(resetError instanceof Error ? resetError.message : "تعذر استعادة القالب"),
  });

  const runPreview = useMutation({
    mutationFn: () => previewFn({ data: { key: template.key, body } }),
    onSuccess: (result) => setPreview(result.text),
    onError: (previewError) => {
      const message = previewError instanceof Error ? previewError.message : "تعذر تجهيز المعاينة";
      setError(message);
      toast.error(message);
    },
  });

  return (
    <div className="space-y-3 rounded-xl border p-3">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold">{template.title}</p>
          <Pill tone={template.audience === "owner" ? "warning" : "muted"}>{template.audience === "owner" ? "للمالك" : "للتاجر"}</Pill>
          {template.customized && <Pill tone="success">معدّل</Pill>}
        </div>
        <p className="text-xs text-muted-foreground">{template.description}</p>
        <p className="text-xs text-muted-foreground">
          المتغيرات المسموحة: {template.variables.map((name) => "{" + name + "}").join(" ")}
        </p>
      </div>
      <Textarea rows={8} value={body} onChange={(event) => setBody(event.target.value)} dir="rtl" />
      {!!error && <p className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={save.isPending || body.trim() === template.body.trim()} onClick={() => save.mutate()}>
          {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} حفظ
        </Button>
        <Button size="sm" variant="outline" disabled={runPreview.isPending} onClick={() => runPreview.mutate()}>
          {runPreview.isPending ? <Loader2 className="animate-spin" /> : <Eye />} معاينة
        </Button>
        <Button size="sm" variant="outline" disabled={reset.isPending || !template.customized} onClick={() => reset.mutate()}>
          {reset.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} استعادة الأصل
        </Button>
      </div>
      {!!preview && (
        <div className="rounded-lg bg-muted/60 p-3">
          <p className="mb-1 text-xs font-semibold text-muted-foreground">المعاينة كما ستُرسل الآن</p>
          <p className="whitespace-pre-wrap text-sm leading-6">{preview}</p>
        </div>
      )}
    </div>
  );
}

export function PlatformTemplatesPanel() {
  const queryClient = useQueryClient();
  const overviewFn = useServerFn(getPlatformWhatsAppOverview);
  const overview = useQuery({ queryKey: ["platform-wa-overview"], queryFn: () => overviewFn(), staleTime: 15_000 });

  if (overview.isLoading) return <Loading label="جارٍ تحميل القوالب..." />;
  if (overview.error) {
    return (
      <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
        {overview.error instanceof Error ? overview.error.message : "تعذر تحميل القوالب"}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        التحية {"{التحية}"} تتحدد وقت الإرسال بتوقيت القاهرة: «صباح الخير» من 00:00 لـ 11:59، و«مساء الخير» من 12:00 لـ 23:59. تقدر تشيلها من أي قالب.
      </p>
      {(overview.data?.templates ?? []).map((template) => (
        <TemplateCard
          key={template.key}
          template={template as TemplateRow}
          onSaved={async () => {
            await queryClient.invalidateQueries({ queryKey: ["platform-wa-overview"] });
          }}
        />
      ))}
    </div>
  );
}
