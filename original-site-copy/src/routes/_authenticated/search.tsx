import { useMemo, useState, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Card, EmptyState, ErrorBox, Field, Loading, PageHeader, SearchBox } from "@/components/app/common";
import { NativeSelect } from "@/components/app/native-select";
import { CustomerCard } from "@/components/app/customer-card";
import { usePaymentMap } from "@/components/app/use-payment-map";
import { useShowMore } from "@/components/app/show-more";
import { advancedSearchCustomersPageQuery, packagesQuery } from "@/lib/data";
import { packageLabel } from "@/lib/rules";
import { useRenewalDays } from "@/lib/tenant-context";

export const Route = createFileRoute("/_authenticated/search")({
  head: () => ({ meta: [{ title: "البحث المتقدم | Net Lite" }, { name: "description", content: "البحث المتقدم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "البحث المتقدم | Net Lite" }, { property: "og:description", content: "البحث المتقدم وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: SearchPage,
});

type Scope = "any" | "activation" | "family" | "whatsapp" | "renewal" | "name";

function SearchPage() {
  const { secondDay } = useRenewalDays();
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
  useEffect(() => {
    setCursor(null);
    setPreviousCursors([]);
  }, [q, scope, status, pkg, day, payment, type, vip]);

  // Every filter uses the server-paged directory; payment state is fetched only for this page.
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
    enabled: anyFilter,
  });
  const pq = useQuery(packagesQuery());
  const pageRows = pageQuery.data?.rows ?? [];
  const { paymentState: pay, error: paymentError } = usePaymentMap(pageRows.map(customer => customer.id));
  const results = useMemo(
    () => pageRows.filter(customer => payment === "all" || pay(customer.id) === payment),
    [pageRows, payment, pay],
  );
  const { visible, more } = useShowMore(results, JSON.stringify([q, scope, status, pkg, day, payment, type, vip]));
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
  const loading = pageQuery.isLoading;
  const error = pageQuery.error;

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
            {pq.error ? <p className="mt-1 text-xs text-destructive">تعذر تحميل الباقات، فلن يظهر فلتر الباقات.</p> : null}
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
          <ErrorBox error={error} onRetry={() => pageQuery.refetch()} />
        ) : !anyFilter ? (
          <EmptyState title="ابدأ البحث" hint="اكتب رقمًا أو اسمًا أو اختر فلترًا." />
        ) : pageRows.length === 0 ? (
          <EmptyState title="لا توجد نتائج" />
        ) : (
          <>
            <p className="mb-2 text-sm text-muted-foreground">
              {payment === "all" ? `عرض ${pageRows.length} نتيجة في الصفحة` : `${results.length} نتيجة مطابقة لحالة الدفع في هذه الصفحة`}
            </p>
            {paymentError ? <p className="text-xs text-destructive">تعذر تحميل حالة السداد لهذه النتائج.</p> : null}
            {results.length === 0 ? (
              <EmptyState title="لا توجد نتائج مطابقة في هذه الصفحة" />
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {visible.map((c) => <CustomerCard key={c.id} c={c} payment={pay(c.id)} showStatus />)}
              </div>
            )}
            {more}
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
