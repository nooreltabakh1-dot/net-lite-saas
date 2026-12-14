import { createFileRoute, Link, redirect, type ErrorComponentProps } from "@tanstack/react-router";
import { ArrowRight, Building2 } from "lucide-react";
import { Card, PageHeader } from "@/components/app/common";
import { isPlatformOwner } from "@/lib/platform-access";
import { useEffect, useState } from "react";
import { describeMerchantNavigationError, getMerchantNavigationDiagnostics, recordMerchantNavigationStage } from "@/lib/merchant-navigation-diagnostics";

export const Route = createFileRoute("/_authenticated/platform/tenants/$tenantId")({
  // Keep the same owner-only protection as the merchant directory.
  beforeLoad: async () => {
    recordMerchantNavigationStage("profile_route_before_load_started");
    let isOwner: boolean;
    try {
      isOwner = await isPlatformOwner();
    } catch (error) {
      recordMerchantNavigationStage("owner_permission_check_failed", describeMerchantNavigationError(error));
      throw error;
    }
    recordMerchantNavigationStage(isOwner ? "owner_permission_check_passed" : "owner_permission_check_denied");
    if (!isOwner) throw redirect({ to: "/dashboard" });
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
  recordMerchantNavigationStage("profile_route_error_boundary_shown", describeMerchantNavigationError(error));
  const message = describeMerchantNavigationError(error);
  const diagnosticEvents = getMerchantNavigationDiagnostics();

  return (
    <div className="space-y-4 rounded-xl border border-destructive/30 p-5 text-right" dir="rtl">
      <h1 className="text-lg font-bold">تعذر فتح ملف التاجر</h1>
      <p className="text-sm text-muted-foreground">
        ظهر خطأ أثناء تحميل صفحة ملف التاجر. تفاصيل الخطأ للمساعدة في تحديد السبب:
      </p>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs" dir="ltr">
        {message}
      </pre>
      <div className="space-y-2 rounded-lg border p-3">
        <h2 className="text-sm font-bold">سجل مراحل فتح البطاقة</h2>
        {diagnosticEvents.length ? diagnosticEvents.map((event, index) => (
          <div key={index} className="border-b pb-2 text-xs last:border-0" dir="ltr">
            <div>{new Date(event.at).toLocaleTimeString()}</div>
            <strong>{event.stage}</strong>
            {event.details ? <p className="break-all text-muted-foreground">{event.details}</p> : null}
          </div>
        )) : <p className="text-xs text-muted-foreground">لا يوجد سجل ضغط محفوظ.</p>}
      </div>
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
  const [diagnosticEvents, setDiagnosticEvents] = useState(getMerchantNavigationDiagnostics());
  useEffect(() => {
    recordMerchantNavigationStage("profile_page_component_mounted", `tenantId=${tenantId}`);
    setDiagnosticEvents(getMerchantNavigationDiagnostics());
  }, [tenantId]);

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
      <Card className="space-y-2 p-4">
        <h2 className="text-sm font-bold">سجل تشخيص فتح البطاقة</h2>
        {diagnosticEvents.map((event, index) => (
          <div key={index} className="border-b pb-2 text-xs last:border-0" dir="ltr">
            <div>{new Date(event.at).toLocaleTimeString()}</div>
            <strong>{event.stage}</strong>
            {event.details ? <p className="break-all text-muted-foreground">{event.details}</p> : null}
          </div>
        ))}
      </Card>
    </div>
  );
}
