import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock, scopeMock } = vi.hoisted(() => ({ rpcMock: vi.fn(), scopeMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: rpcMock } }));
vi.mock("./offline-customer-cache", () => ({
  loadOfflineCustomers: vi.fn(),
  resolveOfflineCustomerScope: scopeMock,
  saveOfflineCustomers: vi.fn(),
}));
vi.mock("./tenant-context", () => ({ resolveCurrentTenantId: vi.fn() }));

import { appendUniqueBookingRows, bookingCustomersPageQuery } from "./data";

describe("booking customer keyset pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scopeMock.mockResolvedValue({ tenantId: "tenant-1" });
    rpcMock.mockResolvedValue({
      data: { rows: [{ id: "customer-2" }], has_more: true, reserved_count: 8, day1_count: 4, day15_count: 5 },
      error: null,
    });
  });

  it("calls booking_customers_page with the expected tenant, filters and cursor", async () => {
    const cursor = { created_at: "2026-12-20T10:00:00Z", customer_id: "customer-1" };
    const filters = { day: 15 as const, pageSize: 40, cursor, search: "أحمد ١٢٣" };
    const query = bookingCustomersPageQuery(filters);
    const page = await query.queryFn!({} as never);
    expect(rpcMock).toHaveBeenCalledWith("booking_customers_page", {
      p_tenant_id: "tenant-1",
      p_renewal_day: 15,
      p_page_size: 40,
      p_cursor_created_at: cursor.created_at,
      p_cursor_customer_id: cursor.customer_id,
      p_search_text: "أحمد ١٢٣",
    });
    expect(page).toMatchObject({ has_more: true, reserved_count: 8, day1_count: 4, day15_count: 5 });
  });

  it("appends the next page without duplicating customer ids", () => {
    const first = [{ id: "a" }, { id: "b" }];
    const second = [{ id: "b" }, { id: "c" }];
    expect(appendUniqueBookingRows(first, second)).toEqual([{ id: "a" }, { id: "b" }, { id: "c" }]);
  });
});
