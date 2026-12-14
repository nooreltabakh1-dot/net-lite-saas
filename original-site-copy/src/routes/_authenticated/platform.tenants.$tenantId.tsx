import { createFileRoute, Link, redirect, type ErrorComponentProps } from "@tanstack/react-router";
import { ArrowRight, Building2 } from "lucide-react";
import { Card, PageHeader } from "@/components/app/common";
import { isPlatformOwner } from "@/lib/platform-access";

export const Route = createFileRoute("/_authenticated/platform/tenants/$tenantId")({
  // Keep the same owner-only protection as the merchant directory.
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
  },
  head: () => ({ meta: [{ title: "ملف التاجر | إدارة المنصة" }] }),
  component: PlatformMerchantProfile,
  errorComponent: PlatformMerchantProfileError,
});

/**
 * Route-scoped diagnostics: the global error screen hides the thrown error.
 * Keep this page data-free until navigation and route rendering are confirmed.
 */
function PlatformMerchantProfileError({ error, reset }: ErrorComponentProps) {
  console.error("Platform merchant profile route failed:", error);
  const message = error instanceof Error ? error.message : String(error);

  return (
    <div className="space-y-4 rounded-xl border border-destructive/30 p-5 text-right" dir="rtl">
      <h1 className="text-lg font-bold">تعذر فتح ملف التاجر</h1>
      <p className="text-sm text-muted-foreground">
        ظهر خطأ أثناء تحميل صفحة ملف التاجر. تفاصيل الخطأ للمساعدة في تحديد السبب:
      </p>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs" dir="ltr">
        {message}
      </pre>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          حاول مرة أخرى
        </button>
        <Link
          to="/platform/tenants"
          className="rounded-lg border px-4 py-2 text-sm"
        >
          العودة لإدارة التجار
        </Link>
      </div>
    </div>
  );
}

/**
 * Minimal route checkpoint: intentionally renders no merchant data and makes
 * no tenant-scoped requests. This isolates card navigation from profile data
 * loading so the route itself can be verified first.
 */
function PlatformMerchantProfile() {
  const { tenantId } = Route.useParams();

  return (
    <div className="space-y-4" dir="rtl">
      <Link to="/platform/tenants" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowRight className="size-3" /> العودة لإدارة التجار
      </Link>
      <PageHeader title="ملف التاجر" subtitle="تم فتح صفحة ملف التاجر بنجاح." />
      <Card className="space-y-3 p-5">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Building2 className="size-5" />
          </span>
          <div>
            <h2 className="font-bold">صفحة التاجر جاهزة</h2>
            <p className="text-sm text-muted-foreground">هنضيف بيانات التاجر ومعلوماته في الخطوة التالية بعد التأكد من فتح الصفحة.</p>
          </div>
        </div>
        <p className="break-all text-xs text-muted-foreground" dir="ltr">معرّف الملف: {tenantId}</p>
      </Card>
    </div>
  );
}
