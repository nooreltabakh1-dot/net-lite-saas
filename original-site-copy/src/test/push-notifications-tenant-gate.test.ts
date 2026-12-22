import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAndSendUserNotification } from "@/lib/push.server";

const mocks = vi.hoisted(() => ({
  sendFcmToUser: vi.fn(),
  tables: [] as string[],
  tenantEnabled: true,
}));

function tableResult(table: string): { data: unknown; error: unknown } {
  switch (table) {
    case "user_roles":
      return { data: null, error: null };
    case "tenant_memberships":
      return { data: { user_id: "user-1" }, error: null };
    case "user_notifications":
      return { data: { id: "notification-1", payload: {} }, error: null };
    case "notification_preferences":
      return { data: { enabled: true }, error: null };
    case "tenants":
      return { data: { notifications_enabled: mocks.tenantEnabled }, error: null };
    default:
      return { data: [], error: null };
  }
}

function builder(table: string) {
  mocks.tables.push(table);
  const result = tableResult(table);
  const chain: Record<string, unknown> = {};
  const passThrough = () => chain;
  for (const method of ["select", "insert", "update", "upsert", "eq", "is", "or", "neq", "gt", "contains", "in", "order", "limit"]) {
    chain[method] = passThrough;
  }
  chain.maybeSingle = async () => result;
  chain.single = async () => result;
  chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve({ data: result.data, error: result.error }).then(resolve, reject);
  return chain;
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (table: string) => builder(table) },
}));

vi.mock("@/lib/fcm.server", () => ({
  sendFcmToUser: mocks.sendFcmToUser,
}));

const input = {
  recipientUserId: "user-1",
  tenantId: "tenant-1",
  audience: "merchant" as const,
  category: "subscription_status" as const,
  title: "فاتورة جديدة",
  body: "تم إنشاء فاتورة جديدة",
  url: "/invoices",
};

describe("merchant master notification switch", () => {
  beforeEach(() => {
    mocks.tables.length = 0;
    mocks.sendFcmToUser.mockReset();
    mocks.sendFcmToUser.mockResolvedValue(0);
    mocks.tenantEnabled = true;
  });

  it("skips every push when the merchant switch is off, without touching FCM or device tokens", async () => {
    mocks.tenantEnabled = false;

    const result = await createAndSendUserNotification(input);

    expect(result.skipped).toBe("notifications_disabled");
    expect(result.sent).toBe(0);
    expect(mocks.sendFcmToUser).not.toHaveBeenCalled();
    expect(mocks.tables).not.toContain("fcm_tokens");
  });

  it("proceeds to the FCM send when the merchant switch is on", async () => {
    mocks.tenantEnabled = true;

    const result = await createAndSendUserNotification(input);

    expect(result.skipped).not.toBe("notifications_disabled");
    expect(mocks.sendFcmToUser).toHaveBeenCalledTimes(1);
    expect(mocks.sendFcmToUser.mock.calls[0][0]).toBe("user-1");
  });
});
