import { createFileRoute } from "@tanstack/react-router";
import { Card, PageHeader } from "@/components/app/common";

export const Route = createFileRoute("/_authenticated/platform/page-test")({
  head: () => ({ meta: [{ title: "اختبار إنشاء صفحة | إدارة المنصة" }] }),
  component: PlatformPageTest,
});

function PlatformPageTest() {
  return (
    <main className="min-h-[60vh] space-y-4 p-4 text-right" dir="rtl">
      <PageHeader
        title="صفحة الاختبار"
        subtitle="إذا ظهرت لك هذه الرسالة، فهذا يؤكد أن التطبيق أنشأ الصفحة وفتح مسارها بنجاح."
      />
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-bold">تم فتح صفحة الاختبار بنجاح</h2>
        <p className="text-sm text-muted-foreground">
          هذه صفحة مستقلة تمامًا، لا تقرأ بيانات التجار أو العملاء ولا تنفذ أي طلبات إلى قاعدة البيانات.
        </p>
        <p className="break-all text-xs text-muted-foreground" dir="ltr">
          Route: /platform/page-test
        </p>
      </Card>
      <a
        href="/platform/tenants"
        className="inline-flex min-h-11 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium"
      >
        الرجوع إلى إدارة التجار
      </a>
    </main>
  );
}
