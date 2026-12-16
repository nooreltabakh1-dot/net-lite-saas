import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, ErrorBox, Field, Loading, PageHeader, SearchBox } from "@/components/app/common";
import { NativeSelect } from "@/components/app/native-select";
import { CustomerCard } from "@/components/app/customer-card";
import { usePaymentMap } from "@/components/app/use-payment-map";
import { useShowMore } from "@/components/app/show-more";
import { advancedSearchCustomersQuery, packagesQuery } from "@/lib/data";
import { customerMatches, normalizeQuery } from "@/lib/search";
import { packageLabel } from "@/lib/rules";

export const Route = createFileRoute("/_authenticated/search")({
  head: () => ({ meta: [{ title: "البحث المتقدم | Net Lite" }, { name: "description", content: "البحث المتقدم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "البحث المتقدم | Net Lite" }, { property: "og:description", content: "البحث المتقدم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: SearchPage,
});

type Scope = "any" | "activation" | "family" | "whatsapp" | "renewal" | "name";

function SearchPage() {
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<Scope>("any");
  const [status, setStatus] = useState("all");
  const [pkg, setPkg] = useState("all");
  const [day, setDay] = useState("all");
  const [payment, setPayment] = useState("all");
  const [type, setType] = useState("all");
  const anyFilter = q.trim().length > 0 || status !== "all" || pkg !== "all" || day !== "all" || payment !== "all" || type !== "all";
  const cq = useQuery({ ...advancedSearchCustomersQuery(), enabled: anyFilter });
  const pq = useQuery(packagesQuery());
  const pay = usePaymentMap(anyFilter);
  const paymentFilter = payment === "all" ? null : pay;
  const results = useMemo(() => {
    const nq = normalizeQuery(q);
    const digits = nq.replace(/\D/g, "");
    const has = (v: string) => digits.length > 0 && v.replace(/\D/g, "").includes(digits);
    return (cq.data ?? []).filter((c) => {
      if (status !== "all" && c.status !== status) return false;
      if (paymentFilter && paymentFilter(c.id) !== payment) return false;
      const lines = c.subscriptions;
      if (pkg !== "all" && !lines.some((s) => s.package_id === pkg)) return false;
      if (day !== "all" && !lines.some((s) => String(s.renewal_day) === day)) return false;
      if (type !== "all" && !lines.some((s) => s.package_type === type)) return false;
      if (!nq) return true;
      switch (scope) {
        case "activation":
          return lines.some((s) => has(s.activation_number));
        case "family":
          return lines.some((s) => has(s.family_number));
        case "whatsapp":
          return has(c.whatsapp_number);
        case "renewal":
          return has(c.renewal_number);
        case "name":
          return normalizeQuery(c.name).includes(nq);
        default:
          return customerMatches(c, q);
      }
    });
  }, [cq.data, q, scope, status, pkg, day, payment, type, paymentFilter]);
  const { visible, more } = useShowMore(results, JSON.stringify([q, scope, status, pkg, day, payment, type]));

  return (
    <div>
      <PageHeader title="البحث المتقدم" subtitle="ابحث برقم التفعيل أو رقم المجموعة أو رقم واتساب أو الاسم، مع فلاتر إضافية." />
      <Card className="space-y-3">
        <SearchBox value={q} onChange={setQ} placeholder="اكتب الرقم أو الاسم..." />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="البحث في">
            <NativeSelect value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
              <option value="any">كل الحقول</option>
              <option value="activation">رقم التفعيل</option>
              <option value="family">رقم المجموعة العائلية</option>
              <option value="whatsapp">رقم واتساب</option>
              <option value="renewal">رقم التجديد</option>
              <option value="name">الاسم</option>
            </NativeSelect>
          </Field>
          <Field label="حالة العميل">
            <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">الكل</option>
              <option value="active">نشط</option>
              <option value="reserved">محجوز</option>
              <option value="archived">مؤرشف</option>
            </NativeSelect>
          </Field>
          <Field label="حالة الدفع">
            <NativeSelect value={payment} onChange={(e) => setPayment(e.target.value)}>
              <option value="all">الكل</option>
              <option value="paid">مدفوع</option>
              <option value="pending">في مهلة السداد</option>
              <option value="overdue">متأخر</option>
            </NativeSelect>
          </Field>
          <Field label="الباقة">
            <NativeSelect value={pkg} onChange={(e) => setPkg(e.target.value)}>
              <option value="all">كل الباقات</option>
              {(pq.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {packageLabel(p)} — {Number(p.price)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="يوم التجديد">
            <NativeSelect value={day} onChange={(e) => setDay(e.target.value)}>
              <option value="all">الكل</option>
              <option value="1">يوم 1</option>
              <option value="15">يوم 15</option>
            </NativeSelect>
          </Field>
          <Field label="نوع الباقة">
            <NativeSelect value={type} onChange={(e) => setType(e.target.value)}>
              <option value="all">الكل</option>
              <option value="mobile">موبايل</option>
              <option value="air">Air</option>
            </NativeSelect>
          </Field>
        </div>
      </Card>
      <div className="mt-4">
        {cq.isLoading ? (
          <Loading />
        ) : cq.error ? (
          <ErrorBox error={cq.error} onRetry={() => cq.refetch()} />
        ) : !anyFilter ? (
          <EmptyState title="ابدأ البحث" hint="اكتب رقمًا أو اسمًا أو اختر فلترًا." />
        ) : results.length === 0 ? (
          <EmptyState title="لا توجد نتائج" />
        ) : (
          <>
            <p className="mb-2 text-sm text-muted-foreground">{results.length} نتيجة</p>
            <div className="grid gap-3 md:grid-cols-2">
              {visible.map((c) => (
                <CustomerCard key={c.id} c={c} payment={pay(c.id)} showStatus />
              ))}
            </div>
            {more}
          </>
        )}
      </div>
    </div>
  );
}
