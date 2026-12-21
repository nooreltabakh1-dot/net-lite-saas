import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock, scopeMock } = vi.hoisted(() => ({ rpcMock: vi.fn(), scopeMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: rpcMock } }));
vi.mock("./offline-customer-cache", () => ({
  loadOfflineCustomers: vi.fn(),
  resolveOfflineCustomerScope: scopeMock,
  saveOfflineCustomers: vi.fn(),
}));
vi.mock("./tenant-context", () => ({ resolveCurrentTenantId: vi.fn() }));

import { appendUniqueDebtGroups, debtsPageQuery } from "./data";

describe("grouped debts keyset pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scopeMock.mockResolvedValue({ tenantId: "tenant-1" });
    rpcMock.mockResolvedValue({
      data: {
        rows: [{ customer_id: "customer-2", overdue: true, total: 500 }],
        has_more: true,
        counts: { all: 8, overdue: 3, not_sent: 5, sent: 3 },
        total_debt: 4200,
      },
      error: null,
    });
  });

  it("calls debts_page with the selected tab, search and group cursor", async () => {
    const cursor = { overdue: true, total: 700, customer_id: "customer-1" };
    const query = debtsPageQuery({ pageSize: 40, tab: "overdue", search: "أحمد", cursor });
    const page = await query.queryFn!({} as never);
    expect(rpcMock).toHaveBeenCalledWith("debts_page", {
      p_tenant_id: "tenant-1",
      p_tab: "overdue",
      p_search_text: "أحمد",
      p_page_size: 40,
      p_cursor_overdue: true,
      p_cursor_total: 700,
      p_cursor_customer_id: "customer-1",
    });
    expect(page).toMatchObject({ has_more: true, total_debt: 4200, counts: { all: 8 } });
  });

  it("appends a second page without duplicating a customer group", () => {
    const first = [{ customer_id: "a" }, { customer_id: "b" }];
    const second = [{ customer_id: "b" }, { customer_id: "c" }];
    expect(appendUniqueDebtGroups(first, second)).toEqual([
      { customer_id: "a" }, { customer_id: "b" }, { customer_id: "c" },
    ]);
  });
});
