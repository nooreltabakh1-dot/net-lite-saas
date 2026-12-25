import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentTenantId } from "./tenant-context";
import type { Tables } from "@/integrations/supabase/types";
import { loadOfflineCustomers, resolveOfflineCustomerScope, saveOfflineCustomers } from "./offline-customer-cache";
import { nextCycle, parseISO, todayCairo, type PaymentState } from "./rules";
import { customerMatches, normalizeQuery } from "./search";

export type Customer = Tables<"customers">;
export type Subscription = Tables<"subscriptions">;
export type Invoice = Tables<"invoices">;
export type Package = Tables<"packages">;
export type FamilyGroup = Tables<"family_groups">;
export type AppSettings = Tables<"tenant_settings">;
export type PackageHistory = Tables<"package_history">;

/** Compact per-customer payment state data returned by the tenant-scoped RPC. */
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
  "archived_at" | "previous_status" | "created_at"
> & { subscriptions: ArchivedCustomerListLine[] };

/** Minimal reserved-customer rows for booking cards, messages, and activation. */
export type BookingCustomerListLine = Pick<
  Subscription,
  "id" | "status" | "renewal_day" | "package_name" | "package_type" | "size_gb" | "price" |
  "activation_number" | "line_number" | "family_number" | "label" | "imei"
>;
export type BookingCustomerListItem = Pick<
  Customer,
  "id" | "name" | "notes" | "whatsapp_number" | "renewal_number" | "status" | "is_vip" | "created_at"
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

export type ActiveCustomerDirectoryFilters = {
  pageSize?: number;
  cursor?: { created_at: string; id: string } | null;
  search?: string;
  tab?: "active" | "d1" | "d15" | "vip";
  /** Section renewal days: [1, 16] for WE, [1, 15] for Etisalat. The "d15" tab is the section second day. */
  renewalDays?: readonly number[];
};

const secondRenewalDayOf = (days?: readonly number[]): 15 | 16 => (days?.includes(16) ? 16 : 15);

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
          p_renewal_day: filters.tab === "d1" ? 1 : filters.tab === "d15" ? secondRenewalDayOf(filters.renewalDays) : null,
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
              filters.tab === "d15" ? customer.subscriptions.some(s => s.status === "active" && s.renewal_day === secondRenewalDayOf(filters.renewalDays)) : true) &&
            customerMatches(customer, filters.search ?? ""));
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

export const dashboardRenewalCountsQuery = (days: readonly number[] = [1, 15]) => {
  const today = todayCairo();
  const todayDay = parseISO(today).d;
  const nextDay = nextCycle(today, days).day;
  const hasRenewalToday = days.includes(todayDay);

  return queryOptions({
    queryKey: ["customers", "dashboard-renewal-counts", today, days.join("-")],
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
  customer_status: Customer["status"];
  label: Subscription["label"];
  package_name: Subscription["package_name"];
  package_type: Subscription["package_type"];
  size_gb: Subscription["size_gb"];
  price: Subscription["price"];
  invoice_id: string | null;
  invoice_status: Invoice["status"] | null;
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

export type RenewalLinesCursor = {
  customer_created_at: string;
  customer_id: string;
  subscription_created_at: string;
  subscription_id: string;
};

export type RenewalLinesPageFilters = {
  pageSize?: number;
  cursor?: RenewalLinesCursor | null;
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
        return {
          rows: filteredRows,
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
            .select("id,name,status,whatsapp_number,subscriptions!subscriptions_tenant_customer_fkey!inner(id,family_number,status,renewal_day,activation_number,package_type,label,package_name,size_gb,price)")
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

export function appendUniqueBookingRows<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const known = new Set(current.map(row => row.id));
  return [...current, ...incoming.filter(row => !known.has(row.id))];
}

export type BookingCustomersPage = { rows: BookingCustomerListItem[]; has_more: boolean; reserved_count: number; day1_count: number; day15_count: number };
export type BookingCustomersPageFilters = { pageSize?: number; cursor?: { created_at: string; customer_id: string } | null; day?: 1 | 15 | 16 | null; search?: string; renewalDays?: readonly number[] };
export const bookingCustomersPageQuery = (filters: BookingCustomersPageFilters = {}) =>
  queryOptions({
    queryKey: ["customers", "booking-list", filters],
    networkMode: "always" as const,
    queryFn: async (): Promise<BookingCustomersPage> => {
      const scope = await resolveOfflineCustomerScope();
      try {
        if (!scope?.tenantId) throw new Error("تعذر تحديد النشاط الحالي");
        const result = check(await (supabase as any).rpc("booking_customers_page", {
          p_tenant_id: scope.tenantId, p_renewal_day: filters.day ?? null,
          p_page_size: filters.pageSize ?? 40,
          p_cursor_created_at: filters.cursor?.created_at ?? null,
          p_cursor_customer_id: filters.cursor?.customer_id ?? null,
          p_search_text: filters.search?.trim() || null,
        }));
        return { rows: (result?.rows ?? []) as BookingCustomerListItem[], has_more: Boolean(result?.has_more),
          reserved_count: Number(result?.reserved_count ?? 0), day1_count: Number(result?.day1_count ?? 0), day15_count: Number(result?.day15_count ?? 0) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (!cached) throw error;
        const all = cached.filter(c => c.status === "reserved")
          .filter(c => !filters.day || c.subscriptions.some(s => s.status === "active" && s.renewal_day === filters.day))
          .filter(c => customerMatches(c, filters.search ?? ""))
          .sort((x,y) => y.created_at.localeCompare(x.created_at) || y.id.localeCompare(x.id));
        const cursorIndex = filters.cursor ? all.findIndex(c => c.id === filters.cursor?.customer_id) : -1;
        const offset = filters.cursor ? (cursorIndex >= 0 ? cursorIndex + 1 : all.length) : 0;
        const size = filters.pageSize ?? 40;
        return { rows: all.slice(offset, offset + size).map(customer => ({
          id: customer.id, name: customer.name, notes: customer.notes,
          whatsapp_number: customer.whatsapp_number, renewal_number: customer.renewal_number,
          status: customer.status, is_vip: customer.is_vip, created_at: customer.created_at,
          subscriptions: customer.subscriptions.map(s => ({
            id: s.id, status: s.status, renewal_day: s.renewal_day, package_name: s.package_name,
            package_type: s.package_type, size_gb: s.size_gb, price: s.price,
            activation_number: s.activation_number, line_number: s.line_number,
            family_number: s.family_number, label: s.label, imei: s.imei,
          })),
        })), has_more: all.length > offset + size,
          reserved_count: cached.filter(c => c.status === "reserved").length,
          day1_count: cached.filter(c => c.status === "reserved" && c.subscriptions.some(s => s.status === "active" && s.renewal_day === 1)).length,
          day15_count: cached.filter(c => c.status === "reserved" && c.subscriptions.some(s => s.status === "active" && s.renewal_day === secondRenewalDayOf(filters.renewalDays))).length };
      }
    }, staleTime: 30_000,
  });

/** Deduplicate accumulated archive pages by customer id. */
export function appendUniqueArchivedRows<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const known = new Set(current.map(row => row.id));
  return [...current, ...incoming.filter(row => !known.has(row.id))];
}

export type ArchivedCustomerPage = { rows: ArchivedCustomerListItem[]; has_more: boolean; archived_count: number };
export type ArchivedCustomerPageFilters = { pageSize?: number; cursor?: { created_at: string; customer_id: string } | null; search?: string };

/** Server-filtered, keyset-paged archive; offline fallback uses the encrypted customer snapshot. */
export const archivedCustomerPageQuery = (filters: ArchivedCustomerPageFilters = {}) =>
  queryOptions({
    queryKey: ["customers", "archived-list", filters],
    networkMode: "always" as const,
    queryFn: async (): Promise<ArchivedCustomerPage> => {
      const scope = await resolveOfflineCustomerScope();
      try {
        if (!scope?.tenantId) throw new Error("تعذر تحديد النشاط الحالي");
        const result = check(await (supabase as any).rpc("archive_customers_page", {
          p_tenant_id: scope.tenantId,
          p_page_size: filters.pageSize ?? 40,
          p_cursor_created_at: filters.cursor?.created_at ?? null,
          p_cursor_customer_id: filters.cursor?.customer_id ?? null,
          p_search_text: filters.search?.trim() || null,
        }));
        return { rows: (result?.rows ?? []) as ArchivedCustomerListItem[], has_more: Boolean(result?.has_more), archived_count: Number(result?.archived_count ?? 0) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (!cached) throw error;
        const archivedCount = cached.filter(customer => customer.status === "archived").length;
        const all = cached.filter(customer => customer.status === "archived")
          .filter(customer => customerMatches(customer, filters.search ?? ""))
          .sort((x, y) => y.created_at.localeCompare(x.created_at) || y.id.localeCompare(x.id));
        const cursorIndex = filters.cursor ? all.findIndex(customer =>
          customer.created_at === filters.cursor?.created_at && customer.id === filters.cursor?.customer_id) : -1;
        const offset = filters.cursor ? (cursorIndex >= 0 ? cursorIndex + 1 : all.length) : 0;
        const size = filters.pageSize ?? 40;
        return {
          rows: all.slice(offset, offset + size).map(customer => ({
            id: customer.id, name: customer.name, notes: customer.notes,
            whatsapp_number: customer.whatsapp_number, renewal_number: customer.renewal_number,
            status: customer.status, is_vip: customer.is_vip, archived_at: customer.archived_at,
            previous_status: customer.previous_status, created_at: customer.created_at,
            subscriptions: customer.subscriptions.map(subscription => ({
              status: subscription.status, price: subscription.price, renewal_day: subscription.renewal_day,
              package_name: subscription.package_name, package_type: subscription.package_type, size_gb: subscription.size_gb,
              label: subscription.label, activation_number: subscription.activation_number,
              line_number: subscription.line_number, family_number: subscription.family_number, imei: subscription.imei,
            })),
          })),
          has_more: all.length > offset + size,
          archived_count: archivedCount,
        };
      }
    },
    staleTime: 30_000,
  });

/** One customer group returned by the grouped debts RPC. */
export type DebtsPageInvoice = InvoiceWithRefs & { deadline_at: string };
export type DebtsPageGroup = {
  customer_id: string;
  name: string;
  phone: string;
  is_vip: boolean;
  total: number;
  overdue: boolean;
  last_sent: string | null;
  invoices: DebtsPageInvoice[];
};
export type DebtsPageCounts = { all: number; overdue: number; not_sent: number; sent: number };
export type DebtsPage = { rows: DebtsPageGroup[]; has_more: boolean; counts: DebtsPageCounts; total_debt: number };
export type DebtsPageFilters = {
  pageSize?: number;
  tab?: "all" | "overdue" | "not_sent" | "sent";
  search?: string;
  cursor?: { overdue: boolean; total: number; customer_id: string } | null;
};

/** Fetch a single group-keyset page; the RPC calculates global counts independently of tab/search. */
export async function fetchDebtsPage(filters: DebtsPageFilters = {}): Promise<DebtsPage> {
  const scope = await resolveOfflineCustomerScope();
  if (!scope?.tenantId) throw new Error("تعذر تحديد النشاط الحالي");
  const result = check(await (supabase as any).rpc("debts_page", {
    p_tenant_id: scope.tenantId,
    p_tab: filters.tab ?? "all",
    p_search_text: filters.search?.trim() || null,
    p_page_size: filters.pageSize ?? 40,
    p_cursor_overdue: filters.cursor?.overdue ?? null,
    p_cursor_total: filters.cursor?.total ?? null,
    p_cursor_customer_id: filters.cursor?.customer_id ?? null,
  }));
  return {
    rows: (result?.rows ?? []) as DebtsPageGroup[],
    has_more: Boolean(result?.has_more),
    counts: {
      all: Number(result?.counts?.all ?? 0),
      overdue: Number(result?.counts?.overdue ?? 0),
      not_sent: Number(result?.counts?.not_sent ?? 0),
      sent: Number(result?.counts?.sent ?? 0),
    },
    total_debt: Number(result?.total_debt ?? 0),
  };
}

export const debtsPageQuery = (filters: DebtsPageFilters = {}) =>
  queryOptions({
    queryKey: ["invoices", "debts-page", filters],
    networkMode: "always" as const,
    queryFn: () => fetchDebtsPage(filters),
    staleTime: 15_000,
  });

/** Deduplicate accumulated debts pages by customer id (the cursor is group-level). */
export function appendUniqueDebtGroups<T extends { customer_id: string }>(current: T[], incoming: T[]): T[] {
  const known = new Set(current.map(row => row.customer_id));
  return [...current, ...incoming.filter(row => !known.has(row.customer_id))];
}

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

// The debts screen is deliberately not server-paged, unlike renewals, bookings, and archive.
// debts.tsx builds one card per customer by grouping pending invoices, summing each total,
// marking a group overdue if any invoice is overdue, then sorting groups by overdue and total.
// Paging invoice rows would split customers across pages and break those totals and ordering.
// Server-sorting groups would duplicate rules.ts invoiceDeadline/isOverdue in SQL: payment_deadline_at,
// else billing period, else renewal day, else due date, each evaluated at 4pm Cairo—a risk to money logic.
// Revisit if a tenant exceeds a few hundred pending invoices or the screen is measurably slow:
// use a group-level keyset RPC and shared fixtures proving SQL and TypeScript deadline rules match.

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
      check(await supabase.from("packages").select("id,type,name,size_gb,minutes,price,is_active,is_public,code,notes").order("type").order("size_gb")) ?? [],
    staleTime: 60_000,
  });

export type FamilyLineDirectoryEntry = {
  group_number: string;
  name: string;
  kind: string;
  active_lines: number;
  /** The line's own capacity in GB; null on a deployment without the migration. */
  capacity_gb?: number | null;
  /** How many customers the merchant wants on the line; null means he set none. */
  customer_limit?: number | null;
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

/** A subscription/customer pair embedded in one server-paged family group. */
export type GroupsPageMember = {
  customer_id: string;
  customer_name: string;
  customer_status: Customer["status"];
  whatsapp_number: string | null;
  status: Subscription["status"];
  renewal_day: number | null;
  package_type: Subscription["package_type"];
  size_gb: number | null;
  activation_number: string | null;
  line_number: string | null;
};

export type GroupsPageRow = {
  group_id: string;
  group_number: string;
  name: string | null;
  my_etisalat_number: string | null;
  expiry_date: string | null;
  capacity_gb: number | null;
  customer_limit: number | null;
  active_count: number;
  member_count: number;
  has_more: boolean;
  members: GroupsPageMember[];
};

export async function groupsPageQuery(
  tab: "all" | "d1" | "d15",
  search: string,
  offset: number,
  limit = 24,
): Promise<GroupsPageRow[]> {
  const { data, error } = await supabase.rpc("groups_page", {
    p_tab: tab,
    p_search: search || null,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw new Error(arabicError(error));
  return (data ?? []) as unknown as GroupsPageRow[];
}

export function appendUniqueGroupRows<T extends { group_id: string }>(current: T[], incoming: T[]): T[] {
  const known = new Set(current.map(row => row.group_id));
  return [...current, ...incoming.filter(row => !known.has(row.group_id))];
}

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
  // The dashboard counters come from the dashboard_stats RPC and can take a long time on
  // a busy tenant. They are not needed to show the row the person just saved, so they
  // refresh in the background instead of holding the dialog's busy state open.
  if (keys.includes("stats")) void qc.invalidateQueries({ queryKey: ["stats"] });
  return Promise.all(keys.filter((k) => k !== "stats").map((k) => qc.invalidateQueries({ queryKey: [k] })));
}
