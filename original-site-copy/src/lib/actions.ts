import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate, Json } from "@/integrations/supabase/types";
import { arabicError, type CustomerWithLines } from "./data";
import { nowIsoMinute, todayCairo } from "./rules";
import { notifyMerchantOfCustomerCreated, notifyMerchantOfInvoiceCreated, notifyMerchantOfLineCreated } from "./push.functions";
import { queueOfflineCustomerMutation, resolveOfflineCustomerScope } from "./offline-customer-cache";
import { invoiceCreationPayloadMatches, normalizeInvoiceCreationPayload, type InvoiceCreationPayload } from "./invoice-idempotency";

function ok<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw new Error(arabicError(res.error));
  return res.data;
}


const clean = (s: string | null | undefined) => (s ?? "").trim();

function isNetworkFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|network request|load failed|timeout|fetch failed/i.test(message);
}

async function queueCustomerChange(
  id: string,
  kind: "update" | "archive" | "restore" | "delete",
  payload: Record<string, unknown>,
) {
  const scope = await resolveOfflineCustomerScope();
  if (!scope) throw new Error("تعذر تحديد حساب التاجر للنسخة المحلية. اتصل بالإنترنت.");
  return queueOfflineCustomerMutation(scope, { customerId: id, kind, payload });
}

function shouldQueueOffline() {
  return typeof navigator !== "undefined" && !navigator.onLine;
}

async function requireCurrentTenantId() {
  const scope = await resolveOfflineCustomerScope();
  if (!scope?.tenantId) throw new Error("تعذر تحديد نشاطك. سجّل الدخول مرة أخرى ثم حاول.");
  return scope.tenantId;
}


// ---------- Customers ----------
export type CustomerInput = {
  name: string;
  whatsapp_number: string;
  renewal_number: string;
  notes: string;
  status: "active" | "reserved";
  is_vip: boolean;
  auto_invoice: boolean;
};

export type LineInput = {
  package_id: string | null;
  package_type: "mobile" | "air";
  package_name: string;
  size_gb: number;
  price: number;
  label: string;
  activation_number: string;
  line_number: string;
  imei: string;
  family_number: string;
  activation_date: string | null;
  renewal_day: 1 | 15 | 16;
  notes: string;
};

function lineRow(l: LineInput) {
  return {
    package_id: l.package_id,
    package_type: l.package_type,
    package_name: clean(l.package_name),
    size_gb: Number(l.size_gb) || 0,
    price: Number(l.price) || 0,
    label: clean(l.label),
    activation_number: clean(l.activation_number),
    line_number: clean(l.line_number),
    imei: clean(l.imei),
    family_number: clean(l.family_number),
    activation_date: l.activation_date || null,
    renewal_day: l.renewal_day,
    notes: clean(l.notes),
  };
}

function assertRequiredLineDetails(l: LineInput, requireFamily = true) {
  if (!l.package_id) throw new Error("اختر الباقة قبل الحفظ");
  if (!clean(l.activation_number)) throw new Error("رقم التفعيل مطلوب قبل الحفظ");
  if (requireFamily && !clean(l.family_number)) throw new Error("رقم المجموعة العائلية / Emerald مطلوب قبل الحفظ");
  if (l.renewal_day !== 1 && l.renewal_day !== 15 && l.renewal_day !== 16) throw new Error("حدد موعد التجديد يوم 1 أو 15 أو 16");
}

async function assertFamilyGroupExists(familyNumber: string, tenantId: string) {
  const number = clean(familyNumber);
  if (!number) throw new Error("اختار خط عيلة من الخطوط الموجودة في قسم خطوط العيلة");
  const group = ok(await supabase
    .from("family_groups")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("group_number", number)
    .maybeSingle());
  if (!group) throw new Error("رقم خط العيلة غير موجود في قسم خطوط العيلة. اختار خطًا مسجلًا أو أضفه أولًا من قسم خطوط العيلة.");
}

export async function createCustomer(c: CustomerInput, firstLine: LineInput) {
  assertRequiredLineDetails(firstLine, c.status !== "reserved");
  const tenantId = await requireCurrentTenantId();
  if (clean(firstLine.family_number)) await assertFamilyGroupExists(firstLine.family_number, tenantId);
  const createdId = ok(await supabase.rpc("create_customer_with_subscription", {
    p_name: clean(c.name),
    p_whatsapp_number: clean(c.whatsapp_number),
    p_renewal_number: clean(c.renewal_number),
    p_notes: clean(c.notes),
    p_status: c.status,
    p_is_vip: c.is_vip,
    p_package_id: firstLine.package_id!,
    p_activation_number: clean(firstLine.activation_number),
    p_family_number: clean(firstLine.family_number),
    p_renewal_day: firstLine.renewal_day,
  }));
  if (!createdId) throw new Error("تعذر حفظ العميل والاشتراك");
  const created = ok(await supabase.from("customers").select("*, subscriptions!subscriptions_tenant_customer_fkey(*)").eq("id", createdId).single()) as unknown as CustomerWithLines;
  // The merchant hears about his own new customer and its first line. A failed
  // notification must never undo a saved customer, so both calls stand alone.
  void notifyMerchantOfCustomerCreated({ data: { customerId: createdId } })
    .catch((error) => console.warn("Could not notify the merchant about the new customer", error));
  const firstLineId = created.subscriptions?.[0]?.id;
  if (firstLineId) {
    void notifyMerchantOfLineCreated({ data: { lineId: firstLineId } })
      .catch((error) => console.warn("Could not notify the merchant about the new line", error));
  }
  return created;
}

export async function updateCustomer(id: string, c: Partial<CustomerInput>) {
  const patch: TablesUpdate<"customers"> = {};
  if (c.name !== undefined) patch.name = clean(c.name);
  if (c.whatsapp_number !== undefined) patch.whatsapp_number = clean(c.whatsapp_number);
  if (c.renewal_number !== undefined) patch.renewal_number = clean(c.renewal_number);
  if (c.notes !== undefined) patch.notes = clean(c.notes);
  if (c.status !== undefined) patch.status = c.status;
  if (c.is_vip !== undefined) patch.is_vip = c.is_vip;
  patch.auto_invoice = true;
  if (shouldQueueOffline()) return queueCustomerChange(id, "update", { patch });
  try {
    const tenantId = await requireCurrentTenantId();
    ok(await supabase.from("customers").update(patch).eq("id", id).eq("tenant_id", tenantId));
  } catch (error) {
    if (isNetworkFailure(error)) return queueCustomerChange(id, "update", { patch });
    throw error;
  }
}

export async function archiveCustomer(id: string, currentStatus: string) {
  const payload = { previousStatus: currentStatus, archivedAt: nowIsoMinute() };
  if (shouldQueueOffline()) return queueCustomerChange(id, "archive", payload);
  try {
    const tenantId = await requireCurrentTenantId();
    ok(await supabase.from("customers").update({
      status: "archived", previous_status: currentStatus, archived_at: payload.archivedAt,
    }).eq("id", id).eq("tenant_id", tenantId));
  } catch (error) {
    if (isNetworkFailure(error)) return queueCustomerChange(id, "archive", payload);
    throw error;
  }
}

export async function restoreCustomer(id: string, previous: string | null) {
  const status = previous === "reserved" ? "reserved" : "active";
  if (shouldQueueOffline()) return queueCustomerChange(id, "restore", { previousStatus: previous });
  try {
    const tenantId = await requireCurrentTenantId();
    ok(await supabase.from("customers").update({ status, archived_at: null, previous_status: null }).eq("id", id).eq("tenant_id", tenantId));
  } catch (error) {
    if (isNetworkFailure(error)) return queueCustomerChange(id, "restore", { previousStatus: previous });
    throw error;
  }
}

export async function deleteCustomer(id: string) {
  if (shouldQueueOffline()) return queueCustomerChange(id, "delete", {});
  try {
    // Invoice-delete triggers enqueue image paths transactionally before the
    // customer cascade completes; the existing cleanup worker removes them.
    const tenantId = await requireCurrentTenantId();
    ok(await supabase.from("customers").delete().eq("id", id).eq("tenant_id", tenantId));
  } catch (error) {
    if (isNetworkFailure(error)) return queueCustomerChange(id, "delete", {});
    throw error;
  }
}

export async function activateCustomer(id: string, activation: { activation_date: string; numbers: Record<string, string>; family_numbers?: Record<string, string> }) {
  const tenantId = await requireCurrentTenantId();
  const familyNumbers = activation.family_numbers ?? {};
  for (const familyNumber of Object.values(familyNumbers)) {
    if (!clean(familyNumber)) throw new Error("أضف رقم خط العيلة لكل خط ناقص قبل التفعيل");
    await assertFamilyGroupExists(familyNumber, tenantId);
  }
  for (const [lineId, num] of Object.entries(activation.numbers)) {
    const patch: TablesUpdate<"subscriptions"> = { activation_date: activation.activation_date };
    if (clean(num)) patch.activation_number = clean(num);
    if (clean(familyNumbers[lineId])) patch.family_number = clean(familyNumbers[lineId]);
    ok(await supabase.from("subscriptions").update(patch).eq("id", lineId).eq("customer_id", id).eq("tenant_id", tenantId));
  }
  ok(await supabase.from("customers").update({ status: "active", activated_at: nowIsoMinute() }).eq("id", id).eq("tenant_id", tenantId));
}

// ---------- Lines ----------
export async function createLine(customerId: string, l: LineInput) {
  assertRequiredLineDetails(l);
  const tenantId = await requireCurrentTenantId();
  await assertFamilyGroupExists(l.family_number, tenantId);
  const customer = ok(await supabase.from("customers").select("status,is_vip").eq("id", customerId).eq("tenant_id", tenantId).single())!;
  const { count, error } = await supabase
    .from("subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", customerId)
    .eq("tenant_id", tenantId);
  if (error) throw new Error(arabicError(error));
  const lineLimit = customer.is_vip ? 20 : 5;
  if ((count ?? 0) >= lineLimit) {
    throw new Error(customer.is_vip
      ? "العميل VIP وصل للحد الأقصى وهو 20 خط. احذف خطًا قبل إضافة خط جديد."
      : "العميل العادي وصل للحد الأقصى وهو 5 خطوط. احذف خطًا قبل إضافة خط جديد.");
  }
  const created = ok(await supabase.from("subscriptions")
    .insert({ ...lineRow(l), activation_date: customer.status === "active" ? todayCairo() : null, customer_id: customerId, tenant_id: tenantId })
    .select("id").single())!;
  // A line was added to an existing customer: the merchant hears about it once
  // the row is saved, and a failed notification never undoes the line.
  void notifyMerchantOfLineCreated({ data: { lineId: created.id } })
    .catch((error) => console.warn("Could not notify the merchant about the new line", error));
}
export async function updateLine(customerId: string, id: string, l: LineInput) {
  assertRequiredLineDetails(l);
  const tenantId = await requireCurrentTenantId();
  await assertFamilyGroupExists(l.family_number, tenantId);
  ok(await supabase.from("subscriptions").update(lineRow(l)).eq("id", id).eq("customer_id", customerId).eq("tenant_id", tenantId));
}
export async function setLineStatus(customerId: string, id: string, status: "active" | "archived") {
  const tenantId = await requireCurrentTenantId();
  ok(await supabase.from("subscriptions").update({ status }).eq("id", id).eq("customer_id", customerId).eq("tenant_id", tenantId));
}
export async function deleteLine(customerId: string, id: string) {
  const tenantId = await requireCurrentTenantId();
  ok(await supabase.from("subscriptions").delete().eq("id", id).eq("customer_id", customerId).eq("tenant_id", tenantId));
}

// ---------- Invoices ----------
export type InvoiceInput = InvoiceCreationPayload & { id: string };

export async function createInvoice(i: InvoiceInput) {
  const tenantId = await requireCurrentTenantId();
  const payload = normalizeInvoiceCreationPayload(i);
  const inserted = await supabase
    .from("invoices")
    .insert({
      id: i.id,
      invoice_number: "",
      ...payload,
      tenant_id: tenantId,
    })
    .select("id")
    .single();

  let id: string;
  if (!inserted.error) {
    id = inserted.data.id;
  } else if (inserted.error.code === "23505") {
    // The client-generated primary key makes an ambiguous retry resolve to
    // the original invoice. Other uniqueness conflicts remain errors.
    const existing = ok(
      await supabase
        .from("invoices")
        .select("id,customer_id,subscription_id,amount,due_date,billing_period,payment_notes")
        .eq("id", i.id)
        .eq("tenant_id", tenantId)
        .maybeSingle(),
    );
    if (!existing) throw new Error(arabicError(inserted.error));
    if (!invoiceCreationPayloadMatches(existing, payload)) {
      throw new Error("مفتاح محاولة إنشاء الفاتورة مستخدم لبيانات مختلفة؛ ابدأ محاولة جديدة.");
    }
    id = existing.id;
  } else {
    throw new Error(arabicError(inserted.error));
  }
  // The invoice row is already committed, so the merchant notification must not hold
  // the save open: it is a server-function round trip plus a push send, and the person
  // in front of the form is waiting on the invoice, not on the notification.
  void notifyMerchantOfInvoiceCreated({ data: { invoiceId: id } })
    .catch((error) => console.warn("Could not notify merchant about invoice creation", error));
  return id;
}

export async function updateInvoice(customerId: string, id: string, patch: TablesUpdate<"invoices">) {
  const tenantId = await requireCurrentTenantId();
  const updated = ok(
    await supabase.from("invoices").update(patch).eq("id", id).eq("customer_id", customerId).eq("tenant_id", tenantId).eq("status", "pending").select("id").maybeSingle(),
  );
  if (!updated) throw new Error("لا يمكن تعديل فاتورة بعد تأكيد الدفع.");
}

export async function invoiceImageUrl(path: string) {
  const res = await supabase.storage.from("invoice-images").createSignedUrl(path, 60 * 10);
  if (res.error) throw new Error("تعذر تحميل الصورة");
  return res.data.signedUrl;
}

export async function markPaid(customerId: string, id: string, opts: { notes?: string; transfer_from?: string }) {
  const tenantId = await requireCurrentTenantId();
  const updated = ok(
    await supabase
      .from("invoices")
      .update({
        status: "paid",
        paid_at: nowIsoMinute(),
        payment_notes: clean(opts.notes),
        transfer_from: clean(opts.transfer_from),
      })
      .eq("id", id)
      .eq("customer_id", customerId)
      .eq("tenant_id", tenantId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle(),
  );
  if (!updated) throw new Error("الفاتورة لم تعد معلقة أو تم تأكيد دفعها بالفعل.");
}

export async function deleteInvoice(customerId: string, id: string) {
  // The database trigger enqueues the image path in the same transaction as
  // the invoice deletion, so a failed Storage request remains retryable.
  const tenantId = await requireCurrentTenantId();
  ok(await supabase.from("invoices").delete().eq("id", id).eq("customer_id", customerId).eq("tenant_id", tenantId));
}

export async function markRequestSent(ids: string[]) {
  if (!ids.length) return;
  const tenantId = await requireCurrentTenantId();
  ok(await supabase.from("invoices").update({ payment_request_sent_at: nowIsoMinute() }).in("id", ids).eq("tenant_id", tenantId));
}

export async function generateInvoices(period: string) {
  return ok(await supabase.rpc("generate_invoices", { p_period: period })) as number;
}

export async function generateDueInvoices() {
  return ok(await supabase.rpc("generate_due_invoices")) as number;
}

// ---------- Packages ----------
export type PackageInput = {
  code: string;
  name: string;
  type: "mobile" | "air";
  size_gb: number;
  minutes: number;
  price: number;
  is_active: boolean;
  notes: string;
};
export async function savePackage(id: string | null, p: PackageInput) {
  const row = { ...p, code: clean(p.code), name: clean(p.name), notes: clean(p.notes), size_gb: Number(p.size_gb) || 0, minutes: Number(p.minutes) || 0, price: Number(p.price) || 0 };
  if (id) ok(await supabase.from("packages").update(row).eq("id", id));
  else ok(await supabase.from("packages").insert(row));
}
/** Show or hide a package on the merchant's public price list. */
export async function setPackageVisibility(id: string, isPublic: boolean) {
  ok(await supabase.from("packages").update({ is_public: isPublic }).eq("id", id));
}
export async function deletePackage(id: string) {
  ok(await supabase.from("packages").delete().eq("id", id));
}

// ---------- Groups ----------
export async function saveGroup(id: string | null, g: { group_number: string; name: string; kind: "family" | "emerald"; expiry_date: string | null; my_etisalat_number: string; notes: string }) {
  const row = { ...g, group_number: clean(g.group_number), name: clean(g.name), my_etisalat_number: clean(g.my_etisalat_number), notes: clean(g.notes), expiry_date: g.expiry_date || null };
  if (id) {
    // Change the group's number and every linked subscription in one database transaction.
    ok(await supabase.rpc("update_family_group", {
      p_group_id: id,
      p_group_number: row.group_number,
      p_name: row.name,
      p_kind: row.kind,
      p_expiry_date: row.expiry_date,
      p_my_etisalat_number: row.my_etisalat_number,
      p_notes: row.notes,
    }));
  } else {
    ok(await supabase.from("family_groups").insert(row));
  }
}
export async function deleteGroup(id: string) {
  ok(await supabase.from("family_groups").delete().eq("id", id));
}

// ---------- Settings ----------
export async function saveSettings(patch: TablesUpdate<"tenant_settings">) {
  // Resolve the signed-in merchant's tenant explicitly. RLS remains the
  // authorization boundary, while the filter prevents an unscoped UPDATE.
  const { data: tenantId, error: tenantError } = await supabase.rpc("current_tenant_id");
  if (tenantError) throw new Error(arabicError(tenantError));
  if (!tenantId) throw new Error("تعذر تحديد نشاطك. سجّل الدخول مرة أخرى ثم حاول حفظ الإعدادات.");

  const { data, error } = await supabase
    .from("tenant_settings")
    .update(patch)
    .eq("tenant_id", tenantId)
    .select("tenant_id")
    .maybeSingle();

  if (error) {
    // Keep technical diagnostics out of the UI, but retain the database
    // error code/message for safe troubleshooting without logging form data.
    console.error("Failed to save tenant settings", {
      code: error.code,
      message: error.message,
      hint: error.hint,
    });
    throw new Error(arabicError(error));
  }
  if (!data) throw new Error("لم يتم العثور على إعدادات هذا النشاط. حدّث الصفحة وحاول مرة أخرى.");
}

export async function importBackup(payload: unknown) {
  return ok(await supabase.rpc("import_backup", { payload: payload as Json })) as Record<string, Record<string, number>>;
}

export async function importMerchantBackup(payload: unknown) {
  return ok(await supabase.rpc("import_backup_merchant", { payload: payload as Json })) as Record<string, Record<string, number>>;
}

export async function addAllowedEmail(email: string) {
  ok(await supabase.from("allowed_emails").insert({ email: clean(email).toLowerCase() }));
}
export async function removeAllowedEmail(email: string) {
  ok(await supabase.from("allowed_emails").delete().eq("email", email));
}
