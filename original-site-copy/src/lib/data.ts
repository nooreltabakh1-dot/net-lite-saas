import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { loadOfflineCustomers, resolveOfflineCustomerScope, saveOfflineCustomers } from "./offline-customer-cache";
import type { DeadlineInvoice } from "./rules";

export type Customer = Tables<"customers">;
export type Subscription = Tables<"subscriptions">;
export type Invoice = Tables<"invoices">;
export type Package = Tables<"packages">;
export type FamilyGroup = Tables<"family_groups">;
export type AppSettings = Tables<"tenant_settings">;
export type PackageHistory = Tables<"package_history">;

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

/** Lightweight payload for the active-customer directory; details load on demand. */
export const activeCustomerListQuery = () =>
  queryOptions({
    queryKey: ["customers", "active-list"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<ActiveCustomerListItem>((from, to) =>
          supabase
            .from("customers")
            .select("id,name,whatsapp_number,renewal_number,notes,status,is_vip,subscriptions!subscriptions_tenant_customer_fkey(id,status,renewal_day,package_name,package_type,size_gb,price,activation_number,line_number,family_number,imei,label)")
            .eq("status", "active")
            .order("created_at", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: ActiveCustomerListItem[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached.filter((customer) => customer.status === "active");
        throw error;
      }
    },
    staleTime: 5 * 60_000,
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

/** Minimal active-line renewal data used by the dashboard counters. */
export type DashboardRenewalLine = Pick<Subscription, "status" | "renewal_day">;
export type DashboardRenewalCustomer = { subscriptions: DashboardRenewalLine[] };

/** Keep dashboard renewal counters accurate without downloading full customer records. */
export const dashboardRenewalCountsQuery = () =>
  queryOptions({
    queryKey: ["customers", "dashboard-renewal-counts"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<DashboardRenewalCustomer>((from, to) =>
          supabase
            .from("customers")
            .select("subscriptions!subscriptions_tenant_customer_fkey(status,renewal_day)")
            .neq("status", "archived")
            .order("created_at", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: DashboardRenewalCustomer[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached
          .filter((customer) => customer.status !== "archived")
          .map((customer) => ({
            subscriptions: customer.subscriptions.map(({ status, renewal_day }) => ({ status, renewal_day })),
          }));
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** Minimal customer and line data for the renewals calendar/list. */
export type RenewalListLine = Pick<
  Subscription,
  "id" | "status" | "renewal_day" | "price" | "package_name" | "package_type" | "size_gb" |
  "activation_number" | "family_number" | "label"
>;
export type RenewalListCustomer = Pick<
  Customer,
  "id" | "name" | "is_vip" | "status" | "whatsapp_number" | "renewal_number"
> & { subscriptions: RenewalListLine[] };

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

/** Minimal subscription fields for package subscriber counts. */
export type PackageSubscriberLine = Pick<Subscription, "package_id" | "status">;
export type PackageSubscriberCustomer = { subscriptions: PackageSubscriberLine[] };

export const packageSubscriberCountsQuery = () =>
  queryOptions({
    queryKey: ["customers", "package-subscriber-counts"],
    networkMode: "always" as const,
    queryFn: async () => {
      const scope = await resolveOfflineCustomerScope();
      try {
        return await fetchAll<PackageSubscriberCustomer>((from, to) =>
          supabase
            .from("customers")
            .select("subscriptions!subscriptions_tenant_customer_fkey(package_id,status)")
            .in("status", ["active", "reserved"])
            .order("created_at", { ascending: false })
            .range(from, to) as unknown as PromiseLike<{ data: PackageSubscriberCustomer[] | null; error: unknown }>,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
        if (!scope || (!offline && !networkFailure)) throw error;
        const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
        if (cached) return cached
          .filter((customer) => customer.status === "active" || customer.status === "reserved")
          .map((customer) => ({
            subscriptions: customer.subscriptions.map(({ package_id, status }) => ({ package_id, status })),
          }));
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
            .select("id,name,status,whatsapp_number,subscriptions!subscriptions_tenant_customer_fkey(id,family_number,status,renewal_day,activation_number,package_type,label,package_name,size_gb,price)")
            .order("created_at", { ascending: false })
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

/** Read one tenant-scoped server page and its exact filtered count. */
export const MERCHANT_LIST_PAGE_SIZE = 30;
export type MerchantCustomerPage<T> = { rows: T[]; total_count: number };
export type MerchantCustomerCounts = { total: number; day_1: number; day_15: number; vip: number };

export async function fetchMerchantCustomerPage<T>(
  status: "active" | "reserved",
  page: number,
  renewalDay: 1 | 15 | null = null,
  vip: boolean | null = null,
): Promise<MerchantCustomerPage<T>> {
  const scope = await resolveOfflineCustomerScope();
  try {
    const result = check(await supabase.rpc("merchant_customer_page", {
      p_status: status,
      p_page: page,
      p_page_size: MERCHANT_LIST_PAGE_SIZE,
      p_renewal_day: renewalDay,
      p_vip: vip,
    }));
    return result as unknown as MerchantCustomerPage<T>;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
    if (!scope || (!offline && !networkFailure)) throw error;
    const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
    if (!cached) throw error;
    const filtered = cached.filter((customer) =>
      customer.status === status
      && (vip === null || customer.is_vip === vip)
      && (renewalDay === null || customer.subscriptions.some((line) =>
        line.status === "active" && line.renewal_day === renewalDay
      ))
    );
    return {
      rows: filtered.slice(page * MERCHANT_LIST_PAGE_SIZE, (page + 1) * MERCHANT_LIST_PAGE_SIZE) as unknown as T[],
      total_count: filtered.length,
    };
  }
}

export async function fetchMerchantCustomerCounts(status: "active" | "reserved"): Promise<MerchantCustomerCounts> {
  const scope = await resolveOfflineCustomerScope();
  try {
    return check(await supabase.rpc("merchant_customer_list_counts", { p_status: status })) as unknown as MerchantCustomerCounts;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
    if (!scope || (!offline && !networkFailure)) throw error;
    const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
    if (!cached) throw error;
    const rows = cached.filter((customer) => customer.status === status);
    return {
      total: rows.length,
      day_1: rows.filter((customer) => customer.subscriptions.some((line) => line.status === "active" && line.renewal_day === 1)).length,
      day_15: rows.filter((customer) => customer.subscriptions.some((line) => line.status === "active" && line.renewal_day === 15)).length,
      vip: rows.filter((customer) => customer.is_vip).length,
    };
  }
}

/** Fetch one real server-side page of archived customers. */
export const ARCHIVED_CUSTOMER_PAGE_SIZE = 30;

export async function fetchArchivedCustomerPage(page: number): Promise<ArchivedCustomerListItem[]> {
  const scope = await resolveOfflineCustomerScope();
  try {
    return check(
      await supabase
        .from("customers")
        .select("id,name,notes,whatsapp_number,renewal_number,status,is_vip,archived_at,previous_status,subscriptions!subscriptions_tenant_customer_fkey(status,price,renewal_day,package_name,package_type,size_gb,label,activation_number,line_number,family_number,imei)")
        .eq("status", "archived")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(page * ARCHIVED_CUSTOMER_PAGE_SIZE, (page + 1) * ARCHIVED_CUSTOMER_PAGE_SIZE - 1),
    ) as ArchivedCustomerListItem[];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    const networkFailure = /failed to fetch|networkerror|network request|تعذر الاتصال بالخادم|load failed|timeout/i.test(message);
    if (!scope || (!offline && !networkFailure)) throw error;
    const cached = await loadOfflineCustomers<CustomerWithLines[]>(scope);
    if (cached) {
      return cached
        .filter((customer) => customer.status === "archived")
        .slice(page * ARCHIVED_CUSTOMER_PAGE_SIZE, (page + 1) * ARCHIVED_CUSTOMER_PAGE_SIZE)
        .map((customer) => ({
          id: customer.id,
          name: customer.name,
          notes: customer.notes,
          whatsapp_number: customer.whatsapp_number,
          renewal_number: customer.renewal_number,
          status: customer.status,
          is_vip: customer.is_vip,
          archived_at: customer.archived_at,
          previous_status: customer.previous_status,
          subscriptions: customer.subscriptions.map(({ status, price, renewal_day, package_name, package_type, size_gb, label, activation_number, line_number, family_number, imei }) => ({
            status, price, renewal_day, package_name, package_type, size_gb, label, activation_number, line_number, family_number, imei,
          })),
        }));
    }
    throw error;
  }
}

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

type DeadlinePaymentMapInvoice = DeadlineInvoice & { customer_id: string };

/** Invoice history needed to distinguish customers with no invoices from customers who have paid. */
export const paymentMapInvoicesQuery = (customerIds?: string[]) =>
  queryOptions({
    queryKey: customerIds ? ["invoices", "payment-map", customerIds] : ["invoices", "payment-map"],
    queryFn: async () => {
      if (customerIds && customerIds.length === 0) return [];
      return fetchAll<DeadlinePaymentMapInvoice>((from, to) => {
        let query = supabase
          .from("invoices")
          .select("customer_id,status,due_date,payment_deadline_at,billing_period,subscription:subscriptions!invoices_tenant_subscription_fkey(renewal_day)");
        if (customerIds) query = query.in("customer_id", customerIds);
        return query
          .order("due_date", { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: DeadlinePaymentMapInvoice[] | null; error: unknown }>;
      });
    },
    staleTime: 30_000,
  });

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
        return q.order("due_date", { ascending: false }).order("created_at", { ascending: false }).range(from, to) as unknown as PromiseLike<{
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
          .order("created_at", { ascending: false }),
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
          .limit(1),
      ) ?? [],
    staleTime: 30_000,
  });

export const packagesQuery = () =>
  queryOptions({
    queryKey: ["packages"],
    queryFn: async () =>
      check(await supabase.from("packages").select("*").order("type").order("size_gb")) ?? [],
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
