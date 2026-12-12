import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSessionMock, rpcMock, fromMock, readOfflineAppStateMock, isNetworkUnavailableMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  readOfflineAppStateMock: vi.fn(),
  isNetworkUnavailableMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: getSessionMock },
    rpc: rpcMock,
    from: fromMock,
  },
}));

vi.mock("@/lib/offline-app-state", () => ({
  readOfflineAppState: readOfflineAppStateMock,
  isNetworkUnavailable: isNetworkUnavailableMock,
}));

async function loadPlatformAccess() {
  return import("./platform-access");
}

describe("platform access identity isolation", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    readOfflineAppStateMock.mockReturnValue(null);
    isNetworkUnavailableMock.mockReturnValue(false);
  });

  it("caches owner status per authenticated user, never across users", async () => {
    getSessionMock
      .mockResolvedValueOnce({ data: { session: { user: { id: "owner-user" } } }, error: null })
      .mockResolvedValueOnce({ data: { session: { user: { id: "owner-user" } } }, error: null })
      .mockResolvedValueOnce({ data: { session: { user: { id: "merchant-user" } } }, error: null });
    rpcMock
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null });

    const access = await loadPlatformAccess();

    await expect(access.isPlatformOwner()).resolves.toBe(true);
    await expect(access.isPlatformOwner()).resolves.toBe(true);
    await expect(access.isPlatformOwner()).resolves.toBe(false);

    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(rpcMock).toHaveBeenNthCalledWith(1, "is_owner");
    expect(rpcMock).toHaveBeenNthCalledWith(2, "is_owner");
  });

  it("excludes both the platform owner and the dedicated test tenant from merchant views", async () => {
    rpcMock.mockResolvedValue({ data: "owner-tenant", error: null });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { test_tenant_id: "test-tenant" }, error: null }),
    };
    fromMock.mockReturnValue(query);
    const access = await loadPlatformAccess();

    await expect(access.getPlatformExcludedTenantIds()).resolves.toEqual(["owner-tenant", "test-tenant"]);
    expect(fromMock).toHaveBeenCalledWith("platform_release_settings");
    expect(query.select).toHaveBeenCalledWith("test_tenant_id");
    expect(query.eq).toHaveBeenCalledWith("id", true);
  });

  it("fails closed if the dedicated test tenant setting cannot be read", async () => {
    rpcMock.mockResolvedValue({ data: "owner-tenant", error: null });
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: new Error("settings unavailable") }),
    };
    fromMock.mockReturnValue(query);
    const access = await loadPlatformAccess();

    await expect(access.getPlatformExcludedTenantIds()).rejects.toThrow("settings unavailable");
  });

  it("fails closed when the owner tenant mapping is missing", async () => {
    rpcMock.mockResolvedValue({ data: null, error: null });
    const access = await loadPlatformAccess();

    await expect(access.getPlatformOwnerTenantId()).rejects.toThrow(
      "تعذر تحديد مساحة مالك المنصة",
    );
  });

  it("fails closed when resolving the owner tenant RPC returns an error", async () => {
    rpcMock.mockResolvedValue({ data: null, error: new Error("database unavailable") });
    const access = await loadPlatformAccess();

    await expect(access.getPlatformOwnerTenantId()).rejects.toThrow("database unavailable");
  });

  it("rejects an empty owner tenant identifier", async () => {
    rpcMock.mockResolvedValue({ data: "   ", error: null });
    const access = await loadPlatformAccess();

    await expect(access.getPlatformOwnerTenantId()).rejects.toThrow(
      "تعذر تحديد مساحة مالك المنصة",
    );
  });

  it("does not turn an online owner lookup error into a merchant result", async () => {
    getSessionMock.mockResolvedValue({
      data: { session: { user: { id: "owner-user" } } },
      error: null,
    });
    rpcMock.mockResolvedValue({ data: null, error: new Error("permission denied") });

    const access = await loadPlatformAccess();

    await expect(access.isPlatformOwner()).rejects.toThrow("permission denied");
  });

  it("uses only the matching user's cached owner flag when offline", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    getSessionMock.mockResolvedValue({
      data: { session: { user: { id: "owner-user" } } },
      error: null,
    });
    rpcMock.mockResolvedValue({ data: null, error: new Error("network request failed") });
    isNetworkUnavailableMock.mockReturnValue(true);
    readOfflineAppStateMock.mockImplementation((userId: string) =>
      userId === "owner-user" ? { userId, isPlatformOwner: true } : null,
    );

    const access = await loadPlatformAccess();

    await expect(access.isPlatformOwner()).resolves.toBe(true);
    expect(readOfflineAppStateMock).toHaveBeenCalledWith("owner-user");
  });
  it("does not reuse an owner's offline flag for a different signed-in user", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    getSessionMock.mockResolvedValue({
      data: { session: { user: { id: "merchant-user" } } },
      error: null,
    });
    rpcMock.mockResolvedValue({ data: null, error: new Error("network request failed") });
    isNetworkUnavailableMock.mockReturnValue(true);
    readOfflineAppStateMock.mockImplementation((userId: string) =>
      userId === "owner-user" ? { userId, isPlatformOwner: true } : null,
    );

    const access = await loadPlatformAccess();

    await expect(access.isPlatformOwner()).rejects.toThrow("network request failed");
    expect(readOfflineAppStateMock).toHaveBeenCalledWith("merchant-user");
  });

});
