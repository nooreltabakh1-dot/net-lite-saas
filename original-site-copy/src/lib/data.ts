import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentTenantId } from "./tenant-context";
import type { Tables } from "@/integrations/supabase/types";
import { loadOfflineCustomers, resolveOfflineCustomerScope, saveOfflineCustomers } from "./offline-customer-cache";
import { nextCycle, parseISO, todayCairo, type PaymentState } from "./rules";
import { normalizeQuery } from "./search";

export type Customer = Tables<"customers">;
export type Subscription = Tables<"subscriptions">;
export type Invoice = Tables<"invoices">;
export type Package = Tables<"packages">;
export type FamilyGroup = Tables<"family_groups">;
export type AppSettings = Tables<"tenant_settings">;
export type PackageHistory = Tables<"package_history">;

/** Compact per-customer payment state data returned by the tenant-scoped RPC. */
export type CustomerPaymentSummaryRow = {
  customer_id: string;
  has_any_invoice: boolean;
  pending_deadlines: string[];
};

export type CustomerWithLines = Customer & { subscriptions: Subscription[] };

/** Minimal archived-customer rows for the archive cards and restore action. */
export type ArchivedCustomerListLine = Pick<
  Subscription,
  "status" | "price" | "renewal_day" | "package_name" | "package_type" | "size_gb" | "label" |
  "activation_number" | "line_number" | "family_number" | "imei"
>;
export type ArchivedCustomerListItem = Pick<
  Customer,
  "id" | "name" | "notes" | "whatsapp_number" | "renewal_number" | "status" | "is_vip" |
  "archived_at" | "previous_status"
> & { subscriptions: ArchivedCustomerListLine[] };

/** Minimal reserved-customer rows for booking cards, messages, and activation. */
export type BookingCustomerListLine = Pick<
  Subscription,
  "id" | "status" | "renewal_day" | "package_name" | "package_type" | "size_gb" | "price" |
  "activation_number" | "line_number" | "family_number" | "label" | "imei"
>;
export type BookingCustomerListItem = Pick<
  Customer,
  "id" | "name" | "notes" | "whatsapp_number" | "renewal_number" | "status" | "is_vip"
> & { subscriptions: BookingCustomerListLine[] };

export type ActiveCustomerListLine = Pick<
  Subscription,
  "id" | "status" | "renewal_day" | "package_name" | "package_type" | "size_gb" | "price" |
  "activation_number" | "line_number" | "family_number" | "imei" | "label"
>;
export type ActiveCustomerListItem = Pick<
  Customer,
  "id" | "name" | "whatsapp_number" | "renewal_number" | "notes" | "status" | "is_vip"
> & { subscriptions: ActiveCustomerListLine[] };

/** One server-paged customer directory response. */
export type ActiveCustomerPage = {
  rows: (ActiveCustomerListItem & { created_at: string })[];
  has_more: boolean;
};
function customerMatchesForDirectory(customer: CustomerWithLines, raw: string): boolean {
  const q = raw.trim().toLowerCase().replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  const fields = [customer.name, customer.notes, ...customer.subscriptions.flatMap(s => [s.label, s.package_name])];
  const numbers = [customer.whatsapp_number, customer.renewal_number, ...customer.subscriptions.flatMap(s => [s.activation_number, s.line_number, s.family_number, s.imei])];
  return fields.some(v => (v ?? "").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").includes(q)) ||
    (digits.length >= 3 && numbers.some(v => (v ?? "").replace(/\D/g, "").includes(digits)));
}

export type ActiveCustomerDirectoryFilters = {
  pageSize?: number;
  cursor?: { created_at: string; id: string } | null;
  search?: string;
  tab?: "active" | "d1" | "d15" | "vip";
};

/** Default customer directory path: server-side filters and keyset pagination. */
export const activeCustomerListQuery = (filters: ActiveCustomerDirectoryFilters = {}) =>
  queryOptions({
    queryKey: ["customers", "active-list", filters],
    networkMode: "always" as const,
    queryFn: async (): Promise<ActiveCustomerPage> => {
      const scope = await resolveOfflineCustomerScope();
      try {
        const client = supabase as any;
        if (!scope?.tenantId) throw new Error("تعذر تحديد النشاط الحالي");
        const result = check(await client.rpc("customer_directory_page", {
          p_tenant_id: scope.tenantId,
          p_page_size: filters.pageSize ?? 30,
          p_cursor_created_at: filters.cursor?.created_at ?? null,
          p_cursor_id: filters.cursor?.id ?? null,
          p_search_text: filters.search?.trim() || null,
          p_status: "active",
          p_package_id: null,
          p_family_group: null,
          p_renewal_day: filters.tab === "d1" ? 1 : filters.tab === "d15" ? 15 : null,
          p_package_type: null,
          p_search_scope: "any",
          p_is_vip: filters.tab === "vip" ? true : null,
          p_renewal_active_only: true,
        }));
        return {
          rows: (result?.rows ?? []) as ActiveCustomerPage["rows"],
          has_more: Boolean(result?.has_more),
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) {
          const rows = cached.filter((customer) => customer.status === "active" &&
            (filters.tab === "vip" ? customer.is_vip : filters.tab === "d1" ? customer.subscriptions.some(s => s.status === "active" && s.renewal_day === 1) :
              filters.tab === "d15" ? customer.subscriptions.some(s => s.status === "active" && s.renewal_day === 15) : true) &&
            customerMatchesForDirectory(customer, filters.search ?? ""));
          const offset = filters.cursor ? rows.findIndex(r => r.id === filters.cursor?.id) + 1 : 0;
          const page = rows.slice(Math.max(0, offset), Math.max(0, offset) + (filters.pageSize ?? 30) + 1);
          return { rows: page.slice(0, filters.pageSize ?? 30) as ActiveCustomerPage["rows"], has_more: page.length > (filters.pageSize ?? 30) };
        }
        throw error;
      }
    },
    staleTime: 60_000,
  });

/** Count-only badges: no customer rows are downloaded for tab totals. */
export const activeCustomerDirectoryCountsQuery = () =>
  queryOptions({
    queryKey: ["customers", "active-directory-counts"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      if (!scope?.tenantId) throw new Error("تعذر تحديد النشاط الحالي");
      const client = supabase as any;
      return check(await client.rpc("customer_directory_counts", { p_tenant_id: scope.tenantId })) as {
        active: number; renewal_1: number; renewal_15: number; vip: number;
      };
    },
    staleTime: 60_000,
  });

export type InvoiceWithRefs = Invoice & {
  customer: Pick<Customer, "id" | "name" | "whatsapp_number" | "renewal_number" | "status" | "is_vip"> | null;
  subscription: Pick<
    Subscription,
    "id" | "package_name" | "package_type" | "size_gb" | "renewal_day" | "activation_number" | "label" | "family_number"
  > & { line_number?: string } | null;
};

export interface DashboardStats {
  active_customers: number;
  reserved_customers: number;
  archived_customers: number;
  active_lines: number;
  unpaid_invoices: number;
  overdue_invoices: number;
  debtors: number;
  pending_amount: number;
  paid_amount_month: number;
  paid_count_month: number;
  today: string;
}

const ERRORS: [RegExp, string][] = [
  [/duplicate key.*invoice_number/i, "رقم الفاتورة مستخدم من قبل"],
  [/duplicate key.*subscription_id_billing_period/i, "توجد فاتورة لنفس الخط في نفس الدورة"],
  [/duplicate key.*group_number/i, "رقم المجموعة موجود بالفعل"],
  [/duplicate key/i, "هذه البيانات موجودة بالفعل"],
  [/row-level security|permission denied|غير مصرح/i, "ليس لديك صلاحية لتنفيذ هذه العملية"],
  [/Failed to fetch|NetworkError|network/i, "تعذر الاتصال بالخادم، تحقق من الإنترنت وحاول مرة أخرى"],
  [/violates foreign key/i, "لا يمكن الحذف لارتباطه ببيانات أخرى"],
];

export function arabicError(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  for (const [re, ar] of ERRORS) if (re.test(msg)) return ar;
  return /[\u0600-\u06FF]/.test(msg) ? msg : "حدث خطأ غير متوقع، حاول مرة أخرى";
}

function check<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw new Error(arabicError(res.error));
  return res.data;
}


/** Read every row past the 1000-row API cap, page by page. */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const size = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const res = await page(from, from + size - 1);
    const rows = check(res) ?? [];
    out.push(...rows);
    if (rows.length < size) break;
  }
  return out;
}

// Use the composite tenant foreign keys explicitly. The schema has both
// single-column and tenant-scoped FKs, so an unqualified embed is ambiguous
// in PostgREST (HTTP 300).
const INVOICE_SELECT =
  "*, customer:customers!invoices_tenant_customer_fkey(id,name,whatsapp_number,renewal_number,status,is_vip), subscription:subscriptions!invoices_tenant_subscription_fkey(id,package_name,package_type,size_gb,renewal_day,activation_number,line_number,label,family_number)";

export const customersQuery = () =>
  queryOptions({
    queryKey: ["customers"],
    networkMode: "always",
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        const rows = await fetchAll<CustomerWithLines>((from, to) =>
          supabase
            .from("customers")
            .select("*, subscriptions!subscriptions_tenant_customer_fkey(*)")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: CustomerWithLines[] | null; error: unknown }>,
        );
        if (scope) await saveOfflineCustomers(scope, rows);
        return rows;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** Aggregate dashboard renewal counters without downloading customer or subscription rows. */
export type DashboardRenewalCounts = { todayCount: number; nextCount: number };

export const dashboardRenewalCountsQuery = () => {
  const today = todayCairo();
  const todayDay = parseISO(today).d;
  const nextDay = nextCycle(today).day;
  const hasRenewalToday = todayDay === 1 || todayDay === 15;

  return queryOptions({
    queryKey: ["customers", "dashboard-renewal-counts", today],
    networkMode: "always" as const,
    queryFn: async (): Promise<DashboardRenewalCounts> => {
      const scope = await resolveOfflineCustomerScope();
      try {
        const client = supabase as any;
        const tenant = await resolveCurrentTenantId();
        const counts = check(await client.rpc("customer_directory_counts", { p_tenant_id: tenant })) as {
          renewal_subscriptions_1: number;
          renewal_subscriptions_15: number;
        };
        const countForDay = (day: number) => day === 1
          ? counts.renewal_subscriptions_1
          : counts.renewal_subscriptions_15;
        return {
          todayCount: hasRenewalToday ? countForDay(todayDay) : 0,
          nextCount: countForDay(nextDay),
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;

        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (!cached) throw error;
        const activeLines = cached
          .filter((customer) => customer.status !== "archived")
          .flatMap((customer) => customer.subscriptions.filter((line) => line.status === "active"));
        return {
          todayCount: hasRenewalToday ? activeLines.filter((line) => line.renewal_day === todayDay).length : 0,
          nextCount: activeLines.filter((line) => line.renewal_day === nextDay).length,
        };
      }
    },
    staleTime: 5 * 60_000,
  });
};

/** One server-paged renewal line, including its newest invoice for the billing period. */
export type RenewalLinePageRow = {
  subscription_id: string;
  customer_id: string;
  customer_name: string;
  is_vip: boolean;
  customer_status: string;
  label: string | null;
  package_name: string;
  package_type: string;
  size_gb: number | null;
  price: number;
  invoice_id: number | null;
  invoice_status: string | null;
  invoice_due_date: string | null;
  invoice_payment_deadline_at: string | null;
  customer_created_at: string;
  subscription_created_at: string;
};

export type RenewalLinesPage = {
  rows: RenewalLinePageRow[];
  has_more: boolean;
  filtered_count: number;
  totals: { lines: number; expected: number; issued: number; paid: number };
};

export type RenewalLinesPageFilters = {
  pageSize?: number;
  cursor?: {
    customer_created_at: string;
    customer_id: string;
    subscription_created_at: string;
    subscription_id: string;
  } | null;
  day: number;
  period: string;
  search?: string;
  invoiceFilter?: "all" | "none" | "pending" | "paid";
};

/** Server-filtered, keyset-paged renewal lines; offline fallback uses the encrypted customer snapshot. */
export const renewalLinesPageQuery = (filters: RenewalLinesPageFilters) =>
  queryOptions({
    queryKey: ["renewals", "lines-page", filters],
    networkMode: "always" as const,
    queryFn: async (): Promise<RenewalLinesPage> => {
      const scope = await resolveOfflineCustomerScope();
      try {
        if (!scope?.tenantId) throw new Error("تعذر تحديد النشاط الحالي");
        const client = supabase as any;
        const result = check(await client.rpc("renewal_lines_page", {
          p_tenant_id: scope.tenantId,
          p_renewal_day: filters.day,
          p_billing_period: filters.period,
          p_page_size: filters.pageSize ?? 40,
          p_cursor_created_at: filters.cursor?.customer_created_at ?? null,
          p_cursor_customer_id: filters.cursor?.customer_id ?? null,
          p_cursor_subscription_created_at: filters.cursor?.subscription_created_at ?? null,
          p_cursor_subscription_id: filters.cursor?.subscription_id ?? null,
          p_search_text: filters.search?.trim() || null,
          p_invoice_filter: filters.invoiceFilter ?? "all",
        }));
        return {
          rows: (result?.rows ?? []) as RenewalLinesPage["rows"],
          has_more: Boolean(result?.has_more),
          filtered_count: Number(result?.filtered_count ?? 0),
          totals: {
            lines: Number(result?.totals?.lines ?? 0),
            expected: Number(result?.totals?.expected ?? 0),
            issued: Number(result?.totals?.issued ?? 0),
            paid: Number(result?.totals?.paid ?? 0),
          },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (!cached) throw error;

        const q = normalizeQuery(filters.search ?? "");
        const allRows: RenewalLinePageRow[] = cached
          .filter(customer => customer.status === "active" || customer.status === "reserved")
          .flatMap(customer => customer.subscriptions
            .filter(subscription => subscription.status === "active" && subscription.renewal_day === filters.day)
            .map(subscription => ({
              subscription_id: subscription.id,
              customer_id: customer.id,
              customer_name: customer.name,
              is_vip: customer.is_vip,
              customer_status: customer.status,
              label: subscription.label,
              package_name: subscription.package_name,
              package_type: subscription.package_type,
              size_gb: subscription.size_gb,
              price: Number(subscription.price),
              invoice_id: null,
              invoice_status: null,
              invoice_due_date: null,
              invoice_payment_deadline_at: null,
              customer_created_at: customer.created_at,
              subscription_created_at: subscription.created_at,
            })))
          .sort((a, b) => b.customer_created_at.localeCompare(a.customer_created_at) ||
            b.customer_id.localeCompare(a.customer_id) ||
            b.subscription_created_at.localeCompare(a.subscription_created_at) ||
            b.subscription_id.localeCompare(a.subscription_id));

        const totals = {
          lines: allRows.length,
          expected: allRows.reduce((sum, row) => sum + Number(row.price), 0),
          issued: 0,
          paid: 0,
        };
        const filteredRows = allRows.filter(row => {
          if (filters.invoiceFilter === "pending" || filters.invoiceFilter === "paid") return false;
          if (q && !normalizeQuery(row.customer_name).includes(q) &&
            ![cached.find(customer => customer.id === row.customer_id)?.subscriptions.find(subscription => subscription.id === row.subscription_id)?.activation_number,
              cached.find(customer => customer.id === row.customer_id)?.subscriptions.find(subscription => subscription.id === row.subscription_id)?.family_number,
              cached.find(customer => customer.id === row.customer_id)?.whatsapp_number,
              cached.find(customer => customer.id === row.customer_id)?.renewal_number].some(value => (value ?? "").includes(q))) return false;
          return true;
        });
        const offset = filters.cursor
          ? Math.max(0, filteredRows.findIndex(row => row.subscription_id === filters.cursor?.subscription_id &&
            row.customer_id === filters.cursor?.customer_id) + 1)
          : 0;
        const pageSize = filters.pageSize ?? 40;
        return {
          rows: filteredRows.slice(offset, offset + pageSize),
          has_more: false,
          filtered_count: filteredRows.length,
          totals,
        };
      }
    },
    staleTime: 30_000,
  });

/** Lightweight subscription directory rows; full line details remain available in the customer detail query. */
export type SubscriptionListLine = Pick<
  Subscription,
  "id" | "status" | "package_id" | "package_name" | "package_type" | "size_gb" | "price" |
  "renewal_day" | "activation_number" | "family_number" | "line_number" | "imei" | "label" |
  "activation_date" | "notes"
>;
export type SubscriptionListCustomer = Pick<Customer, "id" | "name" | "is_vip" | "status"> & {
  subscriptions: SubscriptionListLine[];
};

export const subscriptionListQuery = () =>
  queryOptions({
    queryKey: ["customers", "subscription-list"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<SubscriptionListCustomer>((from, to) =>
          supabase
            .from("customers")
            .select("id,name,is_vip,status,subscriptions!subscriptions_tenant_customer_fkey(id,status,package_id,package_name,package_type,size_gb,price,renewal_day,activation_number,family_number,line_number,imei,label,activation_date,notes)")
            .in("status", ["active", "reserved"])
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: SubscriptionListCustomer[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached
          .filter((customer) => customer.status === "active" || customer.status === "reserved");
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

export const renewalCustomersQuery = () =>
  queryOptions({
    queryKey: ["customers", "renewals-list"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<RenewalListCustomer>((from, to) =>
          supabase
            .from("customers")
            .select("id,name,is_vip,status,whatsapp_number,renewal_number,subscriptions!subscriptions_tenant_customer_fkey(id,status,renewal_day,price,package_name,package_type,size_gb,activation_number,family_number,label)")
            .in("status", ["active", "reserved"])
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: RenewalListCustomer[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached.filter((customer) => customer.status === "active" || customer.status === "reserved");
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** All invoices for one renewal cycle, paginated to avoid the PostgREST row cap. */
export const renewalPeriodInvoicesQuery = (period: string) =>
  queryOptions({
    queryKey: ["invoices", "period", period],
    queryFn: async () =>
      fetchAll<Pick<Invoice, "id" | "subscription_id" | "status" | "amount" | "due_date" | "payment_deadline_at" | "billing_period">>((from, to) =>
        supabase
          .from("invoices")
          .select("id,subscription_id,status,amount,due_date,payment_deadline_at,billing_period")
          .eq("billing_period", period)
          .order("id", { ascending: true })
          .range(from, to) as unknown as PromiseLike<{
            data: Pick<Invoice, "id" | "subscription_id" | "status" | "amount" | "due_date" | "payment_deadline_at" | "billing_period">[] | null;
            error: unknown;
          }>,
      ),
    staleTime: 30_000,
  });

/** Lightweight rows for the advanced search screen; customer details remain on-demand. */
export type SearchCustomerListLine = Pick<
  Subscription,
  "id" | "status" | "renewal_day" | "package_id" | "package_name" | "package_type" | "size_gb" | "price" |
  "activation_number" | "line_number" | "family_number" | "imei" | "label"
>;
export type SearchCustomerListItem = Pick<
  Customer,
  "id" | "name" | "whatsapp_number" | "renewal_number" | "notes" | "status" | "is_vip"
> & { subscriptions: SearchCustomerListLine[] };

export type AdvancedSearchPage = {
  rows: (SearchCustomerListItem & { created_at: string })[];
  has_more: boolean;
};
export type AdvancedSearchPageFilters = {
  pageSize?: number;
  cursor?: { created_at: string; id: string } | null;
  search?: string;
  scope?: "any" | "activation" | "family" | "whatsapp" | "renewal" | "name";
  status?: string;
  packageId?: string;
  renewalDay?: string;
  packageType?: string;
  isVip?: string;
};

/** Server-filtered Advanced Search page; payment state is resolved for this page only. */
export const advancedSearchCustomersPageQuery = (filters: AdvancedSearchPageFilters) =>
  queryOptions({
    queryKey: ["customers", "advanced-search-page", filters],
    networkMode: "always" as const,
    queryFn: async (): Promise<AdvancedSearchPage> => {
      const client = supabase as any;
      const tenant = await resolveCurrentTenantId();
      const result = check(await client.rpc("customer_directory_page", {
        p_tenant_id: tenant,
        p_page_size: filters.pageSize ?? 30,
        p_cursor_created_at: filters.cursor?.created_at ?? null,
        p_cursor_id: filters.cursor?.id ?? null,
        p_search_text: filters.search?.trim() || null,
        p_status: filters.status && filters.status !== "all" ? filters.status : "all",
        p_package_id: filters.packageId && filters.packageId !== "all" ? filters.packageId : null,
        p_family_group: filters.scope === "family" && filters.search?.trim() ? filters.search.trim() : null,
        p_renewal_day: filters.renewalDay && filters.renewalDay !== "all" ? Number(filters.renewalDay) : null,
        p_package_type: filters.packageType && filters.packageType !== "all" ? filters.packageType : null,
        p_search_scope: filters.scope ?? "any",
        p_is_vip: filters.isVip === "true" ? true : filters.isVip === "false" ? false : null,
        p_renewal_active_only: false,
      }));
      return {
        rows: (result?.rows ?? []) as AdvancedSearchPage["rows"],
        has_more: Boolean(result?.has_more),
      };
    },
    staleTime: 30_000,
  });

export const advancedSearchCustomersQuery = () =>
  queryOptions({
    queryKey: ["customers", "advanced-search-list"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<SearchCustomerListItem>((from, to) =>
          supabase
            .from("customers")
            .select("id,name,whatsapp_number,renewal_number,notes,status,is_vip,subscriptions!subscriptions_tenant_customer_fkey(id,status,renewal_day,package_id,package_name,package_type,size_gb,price,activation_number,line_number,family_number,imei,label)")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: SearchCustomerListItem[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** Per-package active subscriber totals returned by the tenant-scoped database aggregate. */
export type PackageSubscriberCounts = Record<string, number>;

export const packageSubscriberCountsQuery = () =>
  queryOptions({
    queryKey: ["customers", "package-subscriber-counts"],
    networkMode: "always" as const,
    queryFn: async (): Promise<PackageSubscriberCounts> => {
      const scope = await resolveOfflineCustomerScope();
      try {
        const client = supabase as any;
        const tenant = await resolveCurrentTenantId();
        return (check(await client.rpc("customer_directory_counts", { p_tenant_id: tenant })) as {
          package_subscribers: PackageSubscriberCounts;
        }).package_subscribers ?? {};
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) {
          const counts: PackageSubscriberCounts = {};
          for (const customer of cached) {
            if (customer.status !== "active" && customer.status !== "reserved") continue;
            for (const line of customer.subscriptions) {
              if (line.package_id && line.status === "active") counts[line.package_id] = (counts[line.package_id] ?? 0) + 1;
            }
          }
          return counts;
        }
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** Fetch one customer for the detail screen instead of downloading the full tenant list. */
export const customerQuery = (id: string) =>
  queryOptions({
    queryKey: ["customers", "one", id],
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return check(
          await supabase
            .from("customers")
            .select("*, subscriptions!subscriptions_tenant_customer_fkey(*)")
            .eq("id", id)
            .maybeSingle(),
        ) as CustomerWithLines | null;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached.find((customer) => customer.id === id) ?? null;
        throw error;
      }
    },
    staleTime: 30_000,
  });

export type GroupCustomer = Pick<Customer, "id" | "name" | "status" | "whatsapp_number">;
export type GroupSubscription = Pick<
  Subscription,
  "id" | "family_number" | "status" | "renewal_day" | "activation_number" | "package_type" | "label" | "package_name" | "size_gb" | "price"
>;
export type GroupCustomerWithLines = GroupCustomer & { subscriptions: GroupSubscription[] };

/** Narrow customer and line fields needed by family-group screens only. */
export const groupMembersQuery = () =>
  queryOptions({
    queryKey: ["customers", "group-members"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<GroupCustomerWithLines>((from, to) =>
          supabase
            .from("customers")
            .select("id,name,status,whatsapp_number,subscriptions!inner(id,family_number,status,renewal_day,activation_number,package_type,label,package_name,size_gb,price)")
            .not("subscriptions.family_number", "is", null)
            .neq("subscriptions.family_number", "")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: GroupCustomerWithLines[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** Fetch only the customer states needed by a section; keep the encrypted
 * offline snapshot owned exclusively by customersQuery (the complete list). */
export const customersByStatusQuery = (statuses: Array<Customer["status"]>) => {
  const normalizedStatuses = [...new Set(statuses)].sort();
  return queryOptions({
    queryKey: ["customers", "statuses", normalizedStatuses],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<CustomerWithLines>((from, to) =>
          supabase
            .from("customers")
            .select("*, subscriptions!subscriptions_tenant_customer_fkey(*)")
            .in("status", normalizedStatuses)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: CustomerWithLines[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached.filter((customer) => normalizedStatuses.includes(customer.status));
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });
};

/** Download only the reserved-customer fields used by booking and activation workflows. */
export const bookingCustomersQuery = () =>
  queryOptions({
    queryKey: ["customers", "booking-list"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<BookingCustomerListItem>((from, to) =>
          supabase
            .from("customers")
            .select("id,name,notes,whatsapp_number,renewal_number,status,is_vip,subscriptions!subscriptions_tenant_customer_fkey(id,status,renewal_day,package_name,package_type,size_gb,price,activation_number,line_number,family_number,label,imei)")
            .eq("status", "reserved")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: BookingCustomerListItem[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached.filter((customer) => customer.status === "reserved");
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** Download only the fields needed to render, search, restore, and retain archived customers. */
export const archivedCustomerListQuery = () =>
  queryOptions({
    queryKey: ["customers", "archived-list"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<ArchivedCustomerListItem>((from, to) =>
          supabase
            .from("customers")
            .select("id,name,notes,whatsapp_number,renewal_number,status,is_vip,archived_at,previous_status,subscriptions!subscriptions_tenant_customer_fkey(status,price,renewal_day,package_name,package_type,size_gb,label,activation_number,line_number,family_number,imei)")
            .eq("status", "archived")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: ArchivedCustomerListItem[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached.filter((customer) => customer.status === "archived");
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** Compact payment summary returned by the tenant-scoped database function. */
export const customerPaymentSummaryQuery = () =>
  queryOptions({
    queryKey: ["invoices", "payment-map-summary"],
    queryFn: async (): Promise<CustomerPaymentSummaryRow[]> => {
      const { data, error } = await supabase.rpc("customer_payment_summary");
      if (error) throw new Error(arabicError(error));
      return data ?? [];
    },
    staleTime: 30_000,
  });

/** Cache the active tenant id so each rendered customer page needs only one payment-state RPC. */
export const currentTenantIdQuery = () =>
  queryOptions({
    queryKey: ["tenant", "current-id"],
    queryFn: async () => await resolveCurrentTenantId() as string,
    staleTime: 5 * 60_000,
  });

/** Compact tenant-scoped payment states for only the customer cards on screen. */
export const paymentStatesQuery = (tenantId: string, customerIds: string[]) => {
  const ids = [...new Set(customerIds)].sort();
  return queryOptions({
    queryKey: ["customers", "payment-states", tenantId, ids],
    queryFn: async (): Promise<Record<string, PaymentState>> => {
      const rows = check(await (supabase as any).rpc("customer_payment_states", {
        p_tenant_id: tenantId,
        p_customer_ids: ids,
      })) as Array<{ customer_id: string; state: PaymentState }>;
      return Object.fromEntries((rows ?? []).map(({ customer_id, state }) => [customer_id, state]));
    },
    staleTime: 30_000,
  });
};

export const openInvoicesQuery = () =>
  queryOptions({
    queryKey: ["invoices", "open"],
    queryFn: async () => {
      return fetchAll<InvoiceWithRefs>((from, to) =>
        supabase
          .from("invoices")
          .select("id,customer_id,subscription_id,invoice_number,status,amount,due_date,payment_deadline_at,billing_period,payment_request_sent_at,payment_notes,transfer_from,paid_at,customer:customers!invoices_tenant_customer_fkey(id,name,whatsapp_number,renewal_number,status,is_vip),subscription:subscriptions!invoices_tenant_subscription_fkey(id,package_name,package_type,size_gb,renewal_day,activation_number,line_number,label,family_number)")
          .eq("status", "pending")
          .order("due_date", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: InvoiceWithRefs[] | null; error: unknown }>,
      );
    },
    staleTime: 30_000,
  });

export interface InvoiceFilters {
  month?: string | undefined; // YYYY-MM by due date
  status?: "all" | "pending" | "paid" | undefined;
}

export const invoicesQuery = (f: InvoiceFilters) =>
  queryOptions({
    queryKey: ["invoices", "list", f],
    queryFn: async () => {
      return fetchAll<InvoiceWithRefs>((from, to) => {
        let q = supabase.from("invoices").select(INVOICE_SELECT);
        if (f.month) {
          const [y = 2000, m = 1] = f.month.split("-").map(Number);
          const end = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
          q = q.gte("due_date", `${f.month}-01`).lt("due_date", end);
        }
        if (f.status && f.status !== "all") q = q.eq("status", f.status);
        return q.order("due_date", { ascending: false }).order("created_at", { ascending: false })
          .order("id", { ascending: false }).range(from, to) as unknown as PromiseLike<{
          data: InvoiceWithRefs[] | null;
          error: unknown;
        }>;
      });
    },
    staleTime: 30_000,
  });

export const customerInvoicesQuery = (customerId: string) =>
  queryOptions({
    queryKey: ["invoices", "customer", customerId],
    queryFn: async () => {
      return check(
        await supabase
          .from("invoices")
          .select(INVOICE_SELECT)
          .eq("customer_id", customerId)
          .order("invoice_date", { ascending: false })
          .order("created_at", { ascending: false })
            .order("id", { ascending: false }),
      ) as unknown as InvoiceWithRefs[];
    },
    staleTime: 30_000,
  });

export const invoiceQuery = (id: string) =>
  queryOptions({
    queryKey: ["invoices", "one", id],
    queryFn: async () => {
      return check(await supabase.from("invoices").select(INVOICE_SELECT).eq("id", id).maybeSingle()) as unknown as InvoiceWithRefs | null;
    },
    staleTime: 30_000,
  });

export const historyQuery = (customerId: string) =>
  queryOptions({
    queryKey: ["history", customerId],
    queryFn: async () =>
      check(
        await supabase
          .from("package_history")
          .select("*")
          .eq("customer_id", customerId)
          .order("created_at", { ascending: false })
            .order("id", { ascending: false })
          .limit(1),
      ) ?? [],
    staleTime: 30_000,
  });

export const packagesQuery = () =>
  queryOptions({
    queryKey: ["packages"],
    queryFn: async () =>
      check(await supabase.from("packages").select("id,type,name,size_gb,price,is_active,code,notes").order("type").order("size_gb")) ?? [],
    staleTime: 60_000,
  });

export type FamilyLineDirectoryEntry = {
  group_number: string;
  name: string;
  kind: string;
  active_lines: number;
  /** null only when the aggregate RPC is not deployed yet (fallback path). */
  allocated_gb: number | null;
};

/** One small object per family line for the pickers; no customer rows are downloaded. */
export const familyLineDirectoryQuery = () =>
  queryOptions({
    queryKey: ["family-lines", "directory"],
    networkMode: "always" as const,
    queryFn: async (): Promise<FamilyLineDirectoryEntry[]> => {
      const client = supabase as any;
      try {
        const tenant = await resolveCurrentTenantId();
        return (check(await client.rpc("family_group_directory", { p_tenant_id: tenant })) ?? []) as FamilyLineDirectoryEntry[];
      } catch {
        // Older deployments without the migration: still list the lines, without the remaining figure.
        const groups = check(await supabase.from("family_groups").select("group_number,name,kind").order("group_number")) ?? [];
        return groups.map((g) => ({ group_number: g.group_number, name: g.name, kind: g.kind, active_lines: 0, allocated_gb: null }));
      }
    },
    staleTime: 60_000,
  });

export const groupsQuery = () =>
  queryOptions({
    queryKey: ["groups"],
    queryFn: async () =>
      check(await supabase.from("family_groups").select("*").order("group_number")) ?? [],
    staleTime: 30_000,
  });

export const settingsQuery = () =>
  queryOptions({
    queryKey: ["settings"],
    queryFn: async () => check(await supabase.from("tenant_settings").select("*").maybeSingle()),
    staleTime: 5 * 60_000,
  });

export const statsQuery = () =>
  queryOptions({
    queryKey: ["stats"],
    queryFn: async () => check(await supabase.rpc("dashboard_stats")) as unknown as DashboardStats,
    staleTime: 15_000,
  });

export function refreshData(qc: QueryClient, keys: string[] = ["customers", "invoices", "stats", "groups", "history", "packages"]) {
  return Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));
}
