import { useMemo, useState, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, ErrorBox, Field, Loading, PageHeader, SearchBox } from "@/components/app/common";
import { NativeSelect } from "@/components/app/native-select";
import { CustomerCard } from "@/components/app/customer-card";
import { usePaymentMap } from "@/components/app/use-payment-map";
import { useShowMore } from "@/components/app/show-more";
import { advancedSearchCustomersPageQuery, advancedSearchCustomersQuery, packagesQuery } from "@/lib/data";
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
  const [vip, setVip] = useState("all");
  const [cursor, setCursor] = useState<{ created_at: string; id: string } | null>(null);
  const [previousCursors, setPreviousCursors] = useState<Array<{ created_at: string; id: string } | null>>([]);

  const anyFilter = q.trim().length > 0 || status !== "all" || pkg !== "all" || day !== "all" || payment !== "all" || type !== "all" || vip !== "all";
  const paymentPath = payment !== "all";
  useEffect(() => {
    setCursor(null);
    setPreviousCursors([]);
  }, [q, scope, status, pkg, day, payment, type, vip]);

  // Payment filtering deliberately retains the old complete-result query.
  // All non-payment filters use the SQL-filtered keyset page (30 matching rows per page).
  const legacyQuery = useQuery({ ...advancedSearchCustomersQuery(), enabled: anyFilter && paymentPath });
  const pageQuery = useQuery({
    ...advancedSearchCustomersPageQuery({
      pageSize: 30,
      cursor,
      search: q,
      scope,
      status,
      packageId: pkg,
      renewalDay: day,
      packageType: type,
      isVip: vip,
    }),
    enabled: anyFilter && !paymentPath,
  });
  const pq = useQuery(packagesQuery());
  const pay = usePaymentMap(anyFilter);
  const paymentFilter = payment === "all" ? null : pay;

  // This client-side filtering is used only when payment is selected, against the full legacy result set.
  const results = useMemo(() => {
    const nq = normalizeQuery(q);
    const digits = nq.replace(/\\D/g, "");
    const has = (v: string) => digits.length > 0 && v.replace(/\\D/g, "").includes(digits);
    return (legacyQuery.data ?? []).filter((c) => {
      if (status !== "all" && c.status !== status) return false;
      if (paymentFilter && paymentFilter(c.id) !== payment) return false;
      const lines = c.subscriptions;
      if (pkg !== "all" && !lines.some((s) => s.package_id === pkg)) return false;
      if (day !== "all" && !lines.some((s) => String(s.renewal_day) === day)) return false;
      if (type !== "all" && !lines.some((s) => s.package_type === type)) return false;
      if (vip !== "all" && c.is_vip !== (vip === "true")) return false;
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
  }, [legacyQuery.data, q, scope, status, pkg, day, payment, type, vip, paymentFilter]);
  const { visible, more } = useShowMore(results, JSON.stringify([q, scope, status, pkg, day, payment, type, vip]));
  const pageRows = pageQuery.data?.rows ?? [];
  const goNext = () => {
    const last = pageRows[pageRows.length - 1];
    if (!last || !pageQuery.data?.has_more) return;
    setPreviousCursors(current => [...current, cursor]);
    setCursor({ created_at: last.created_at, id: last.id });
  };
  const goPrevious = () => {
    if (!previousCursors.length) return;
    setCursor(previousCursors[previousCursors.length - 1] ?? null);
    setPreviousCursors(current => current.slice(0, -1));
  };
  const loading = paymentPath ? legacyQuery.isLoading : pageQuery.isLoading;
  const error = paymentPath ? legacyQuery.error : pageQuery.error;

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
          <Field label="تصنيف VIP">
            <NativeSelect value={vip} onChange={(e) => setVip(e.target.value)}>
              <option value="all">الكل</option>
              <option value="true">VIP فقط</option>
              <option value="false">غير VIP</option>
            </NativeSelect>
          </Field>
        </div>
      </Card>
      <div className="mt-4">
        {loading ? (
          <Loading />
        ) : error ? (
          <ErrorBox error={error} onRetry={() => paymentPath ? legacyQuery.refetch() : pageQuery.refetch()} />
        ) : !anyFilter ? (
          <EmptyState title="ابدأ البحث" hint="اكتب رقمًا أو اسمًا أو اختر فلترًا." />
        ) : paymentPath ? (
          results.length === 0 ? (
            <EmptyState title="لا توجد نتائج" />
          ) : (
            <>
              <p className="mb-2 text-sm text-muted-foreground">{results.length} نتيجة</p>
              <div className="grid gap-3 md:grid-cols-2">
                {visible.map((c) => <CustomerCard key={c.id} c={c} payment={pay(c.id)} showStatus />)}
              </div>
              {more}
            </>
          )
        ) : pageRows.length === 0 ? (
          <EmptyState title="لا توجد نتائج" />
        ) : (
          <>
            <p className="mb-2 text-sm text-muted-foreground">عرض {pageRows.length} نتيجة في الصفحة</p>
            <div className="grid gap-3 md:grid-cols-2">
              {pageRows.map((c) => <CustomerCard key={c.id} c={c} payment={pay(c.id)} showStatus />)}
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <button className="rounded-md border px-4 py-2 text-sm disabled:opacity-40" disabled={previousCursors.length === 0} onClick={goPrevious}>السابق</button>
              <span className="text-xs text-muted-foreground">30 عميلًا كحد أقصى للصفحة</span>
              <button className="rounded-md border px-4 py-2 text-sm disabled:opacity-40" disabled={!pageQuery.data?.has_more} onClick={goNext}>التالي</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
