import { lazy, Suspense, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Archive, ArchiveRestore, Pencil, Plus, Trash2, UserCheck, History, Receipt, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CustomerStatusBadge, EmptyState, ErrorBox, Loading, Num, Pill, VipCrown } from "@/components/app/common";
import { ConfirmDialog } from "@/components/app/confirm";
import { InvoiceFormDialog, InvoiceRow } from "@/components/app/invoice-dialogs";

const CustomerDialog = lazy(() => import("@/components/app/customer-dialog").then((module) => ({ default: module.CustomerDialog })));
const LineDialog = lazy(() => import("@/components/app/line-dialog").then((module) => ({ default: module.LineDialog })));
const ActivateDialog = lazy(() => import("@/components/app/activate-dialog").then((module) => ({ default: module.ActivateDialog })));
import { PaymentRequestButtons, WhatsAppIconLink } from "@/components/app/whatsapp";
import { useRun } from "@/components/app/use-run";
import { customerInvoicesQuery, customerQuery, historyQuery, type Subscription } from "@/lib/data";
import { archiveCustomer, deleteCustomer, deleteLine, restoreCustomer, setLineStatus } from "@/lib/actions";
import { formatDate, formatDateTime, invoiceDayFor, money, packageLabel } from "@/lib/rules";

export const Route = createFileRoute("/_authenticated/customers/$id")({
  head: () => ({ meta: [{ title: "بيانات العميل | Net Lite" }, { name: "description", content: "بيانات العميل وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:title", content: "بيانات العميل | Net Lite" }, { property: "og:description", content: "بيانات العميل وإدارة بيانات نشاط Net Lite – نت لايت." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: CustomerPage,
});

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-end font-medium">{children}</span>
    </div>
  );
}

function CustomerPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const cq = useQuery(customerQuery(id));
  const iq = useQuery(customerInvoicesQuery(id));
  const hq = useQuery(historyQuery(id));
  const c = cq.data ?? null;
  const [edit, setEdit] = useState(false);
  const [lineDlg, setLineDlg] = useState<{ open: boolean; line: Subscription | null }>({ open: false, line: null });
  const [newInv, setNewInv] = useState(false);
  const [activate, setActivate] = useState(false);
  const [confirm, setConfirm] = useState<null | "archive" | "delete" | { line: Subscription; action: "delete" }>(null);
  const { run, busy } = useRun();

  if (cq.isLoading) return <Loading />;
  if (cq.error) return <ErrorBox error={cq.error} onRetry={() => cq.refetch()} />;
  if (!c) return <EmptyState title="العميل غير موجود" action={<Button asChild><Link to="/customers">العودة للعملاء</Link></Button>} />;

  const invoices = iq.data ?? [];
  const pending = invoices.filter((i) => i.status === "pending");
  const lines = [...c.subscriptions].sort((a, b) => (a.status === b.status ? a.created_at.localeCompare(b.created_at) : a.status === "active" ? -1 : 1));

  return (
    <div className="nl-customer-detail-page space-y-4">
      <button
        type="button"
        onClick={() => {
          if (window.history.length > 1) window.history.back();
          else navigate({ to: c.status === "archived" ? "/archive" : c.status === "reserved" ? "/bookings" : "/customers" });
        }}
        className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowRight className="size-4" /> رجوع
      </button>

      {iq.error && <ErrorBox error={iq.error} onRetry={() => iq.refetch()} />}
      {hq.error && <ErrorBox error={hq.error} onRetry={() => hq.refetch()} />}

      <Card className="nl-customer-detail-card">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              {c.is_vip && <VipCrown className="size-5" />}
              {c.name}
            </h1>
            <div className="mt-2 flex flex-wrap gap-2">
              <CustomerStatusBadge status={c.status} />
              {!c.auto_invoice && <Pill>الفواتير التلقائية متوقفة</Pill>}
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" size="icon" onClick={() => setEdit(true)} aria-label="تعديل">
              <Pencil />
            </Button>
            {c.status === "archived" ? (
              <Button variant="outline" size="icon" disabled={busy} onClick={() => run(() => restoreCustomer(c.id, c.previous_status), "تمت إعادة العميل من الأرشيف", ["customers", "stats"])} aria-label="استرجاع">
                <ArchiveRestore />
              </Button>
            ) : (
              <Button variant="outline" size="icon" onClick={() => setConfirm("archive")} aria-label="أرشفة">
                <Archive />
              </Button>
            )}
            <Button variant="destructive-outline" size="icon" onClick={() => setConfirm("delete")} aria-label="حذف">
              <Trash2 />
            </Button>
          </div>
        </div>
        <div className="mt-4 divide-y">
          {c.whatsapp_number && (
            <div className="flex items-center justify-between gap-3 py-1.5">
              <span className="text-sm text-muted-foreground">واتساب</span>
              <span className="flex items-center gap-2">
                <Num className="font-medium">{c.whatsapp_number}</Num>
                <WhatsAppIconLink phone={c.whatsapp_number} />
              </span>
            </div>
          )}
          {c.renewal_number && <Row label="رقم التجديد"><Num>{c.renewal_number}</Num></Row>}
          {c.notes && <Row label="ملاحظات">{c.notes}</Row>}
          <Row label="تاريخ الإضافة"><Num>{formatDate(c.created_at)}</Num></Row>
        </div>
        {c.status === "reserved" && (
          <Button className="mt-4 w-full" size="lg" onClick={() => setActivate(true)}>
            <UserCheck /> تفعيل العميل
          </Button>
        )}
      </Card>

      {pending.length > 0 && c.status !== "archived" && (
        <Card className="border-warning/40 bg-warning-soft/40">
          <p className="mb-3 font-semibold">
            عليه {pending.length} فاتورة غير مسددة بإجمالي {money(pending.reduce((s, i) => s + Number(i.amount), 0))}
          </p>
          <PaymentRequestButtons name={c.name} phone={c.whatsapp_number || c.renewal_number} invoices={pending} />
        </Card>
      )}

      <Card>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Layers className="size-5" /> الاشتراكات ({lines.length})
          </h2>
          <Button variant="ghost" size="sm" onClick={() => setLineDlg({ open: true, line: null })}>
            <Plus /> إضافة اشتراك
          </Button>
        </div>
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">لا توجد اشتراكات لهذا العميل.</p>
        ) : (
          <div className="space-y-2">
            {lines.map((l) => (
              <div key={l.id} className={`nl-customer-detail-item rounded-xl border p-3 ${l.status === "archived" ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {l.label && <span className="text-muted-foreground">{l.label} · </span>}
                      {packageLabel(l)}
                      {l.package_type === "air" && <Pill className="ms-2" tone="info">Air</Pill>}
                      {l.status === "archived" && <Pill className="ms-2">موقوف</Pill>}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                      <span><span className="text-muted-foreground">السعر: </span><strong>{money(l.price)}</strong></span>
                      <span><span className="text-muted-foreground">يوم التجديد: </span><strong><Num>{l.renewal_day}</Num></strong></span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      موعد نزول الفاتورة: <span className="font-semibold text-foreground">يوم <Num>{invoiceDayFor(l.renewal_day)}</Num></span>
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" size="icon" onClick={() => setLineDlg({ open: true, line: l })} aria-label="تعديل الخط">
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      onClick={() => run(() => setLineStatus(c.id, l.id, l.status === "active" ? "archived" : "active"), l.status === "active" ? "تم إيقاف الخط" : "تم تنشيط الخط", ["customers", "stats"])}
                      aria-label={l.status === "active" ? "إيقاف الخط" : "تنشيط الخط"}
                    >
                      {l.status === "active" ? <Archive /> : <ArchiveRestore />}
                    </Button>
                    <Button variant="ghost" size="icon" className="text-destructive" onClick={() => setConfirm({ line: l, action: "delete" })} aria-label="حذف الخط">
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                {(l.activation_number || l.family_number) && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                    {l.activation_number && (
                      <span className="whitespace-nowrap">
                        <span className="text-muted-foreground">رقم التفعيل </span>
                        <Num className="font-medium text-foreground">{l.activation_number}</Num>
                      </span>
                    )}
                    {l.family_number && (
                      <span className="whitespace-nowrap">
                        <span className="text-muted-foreground">رقم العيلة </span>
                        <Link to="/groups/$number" params={{ number: l.family_number }} className="font-medium text-foreground underline underline-offset-2">
                          <Num>{l.family_number}</Num>
                        </Link>
                      </span>
                    )}
                  </div>
                )}
                {(l.line_number || l.imei) && (
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {l.line_number && <span>الخط: <Num className="text-foreground">{l.line_number}</Num></span>}
                    {l.imei && <span>IMEI: <Num className="text-foreground">{l.imei}</Num></span>}
                  </div>
                )}
                {l.activation_date && <p className="mt-1 text-xs text-muted-foreground">مفعل منذ <Num>{formatDate(l.activation_date)}</Num></p>}
                {l.notes && <p className="mt-1 text-xs text-muted-foreground">{l.notes}</p>}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Receipt className="size-5" /> الفواتير ({invoices.length})
          </h2>
          <Button variant="ghost" size="sm" onClick={() => setNewInv(true)}>
            <Plus /> فاتورة جديدة
          </Button>
        </div>
        {iq.isLoading ? (
          <Loading />
        ) : invoices.length === 0 ? (
          <p className="text-sm text-muted-foreground">لا توجد فواتير بعد.</p>
        ) : (
          <div className="space-y-2">
            {invoices.map((i) => (
              <InvoiceRow key={i.id} invoice={i} lines={c.subscriptions} />
            ))}
          </div>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
          <History className="size-5" /> آخر تغيير في الباقة
        </h2>
        {(hq.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">لا يوجد سجل بعد.</p>
        ) : (
          <ol className="space-y-2 border-s ps-4">
            {(hq.data ?? []).map((h) => (
              <li key={h.id} className="text-sm">
                <p className="font-medium">
                  {packageLabel({ package_name: h.package_name, size_gb: h.size_gb })} · {money(h.price)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {h.note} · <Num>{formatDateTime(h.created_at)}</Num>
                </p>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {(edit || lineDlg.open || activate) && (
        <Suspense fallback={null}>
          <>
            {edit && <CustomerDialog open={edit} onOpenChange={setEdit} customer={c} />}
            {lineDlg.open && <LineDialog open={lineDlg.open} onOpenChange={(v) => setLineDlg((s) => ({ ...s, open: v }))} customerId={c.id} line={lineDlg.line} isVip={c.is_vip} />}
            {activate && <ActivateDialog open={activate} onOpenChange={setActivate} customer={c} />}
          </>
        </Suspense>
      )}
      <InvoiceFormDialog open={newInv} onOpenChange={setNewInv} customerId={c.id} lines={c.subscriptions} />
      <ConfirmDialog
        open={confirm === "archive"}
        onOpenChange={(v) => !v && setConfirm(null)}
        title="أرشفة العميل؟"
        description="سيختفي من القوائم النشطة ولن تصدر له فواتير جديدة. يمكنك استرجاعه من الأرشيف في أي وقت."
        confirmLabel="أرشفة"
        onConfirm={() => run(() => archiveCustomer(c.id, c.status), "تم نقل العميل إلى الأرشيف", ["customers", "stats"])}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(v) => !v && setConfirm(null)}
        destructive
        title="حذف العميل نهائيًا؟"
        description="سيتم حذف العميل وكل خطوطه وفواتيره وصورها نهائيًا ولا يمكن التراجع. للاحتفاظ بالبيانات استخدم الأرشفة."
        confirmLabel="حذف نهائي"
        onConfirm={async () => {
          const r = await run(() => deleteCustomer(c.id), "تم حذف العميل", ["customers", "invoices", "stats"]);
          if (r !== undefined) navigate({ to: "/customers", replace: true });
        }}
      />
      <ConfirmDialog
        open={typeof confirm === "object" && confirm !== null}
        onOpenChange={(v) => !v && setConfirm(null)}
        destructive
        title="حذف الخط؟"
        description="سيتم حذف الخط نهائيًا. الفواتير السابقة تبقى محفوظة على العميل."
        confirmLabel="حذف"
        onConfirm={async () => {
          if (typeof confirm === "object" && confirm) await run(() => deleteLine(c.id, confirm.line.id), "تم حذف الخط", ["customers", "stats"]);
        }}
      />
    </div>
  );
}
