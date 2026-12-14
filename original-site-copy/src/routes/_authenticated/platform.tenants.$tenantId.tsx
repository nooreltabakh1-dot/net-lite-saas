import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { isPlatformOwner } from "@/lib/platform-access";
import { ArrowRight, Building2 } from "lucide-react";
import { Card, PageHeader } from "@/components/app/common";

export const Route = createFileRoute("/_authenticated/platform/tenants/$tenantId")({
  beforeLoad: async () => { if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" }); },
  head: () => ({ meta: [{ title: "ملف التاجر | إدارة المنصة" }] }),
  component: PlatformMerchantProfile,
});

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
