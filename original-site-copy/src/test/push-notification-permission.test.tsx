import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPublicKey: vi.fn(),
  getDeviceState: vi.fn(),
  saveSubscription: vi.fn(),
  setSubscriptionEnabled: vi.fn(),
  getPreferences: vi.fn(),
  setPreference: vi.fn(),
  sendTest: vi.fn(),
  getAppEnabled: vi.fn(),
  setAppEnabled: vi.fn(),
}));

vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-start")>();
  return {
    ...actual,
    useServerFn: (fn: unknown) => fn,
  };
});

vi.mock("@/lib/push.functions", () => ({
  getPushPublicKey: mocks.getPublicKey,
  getPushSubscriptionState: mocks.getDeviceState,
  savePushSubscription: mocks.saveSubscription,
  setPushSubscriptionEnabled: mocks.setSubscriptionEnabled,
  getNotificationPreferences: mocks.getPreferences,
  setNotificationPreference: mocks.setPreference,
  sendPushTestNotification: mocks.sendTest,
  getAppNotificationsEnabled: mocks.getAppEnabled,
  setAppNotificationsEnabled: mocks.setAppEnabled,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const query: Record<string, any> = {};
      for (const method of ["select", "eq", "is", "order"]) {
        query[method] = () => query;
      }
      query["limit"] = async () => ({ data: [], error: null });
      return query;
    },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { PushNotificationsPanel } from "@/routes/_authenticated/settings";

describe("push notification permission synchronization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPublicKey.mockResolvedValue("AQIDBA==");
    mocks.getAppEnabled.mockResolvedValue(true);
    mocks.setAppEnabled.mockResolvedValue({ enabled: true });
    mocks.getDeviceState.mockResolvedValue({ enabled: true, registered: true });
    mocks.saveSubscription.mockResolvedValue({ success: true });
    mocks.setSubscriptionEnabled.mockResolvedValue({ success: true });
    mocks.getPreferences.mockResolvedValue({});
    mocks.setPreference.mockResolvedValue({ success: true });
    mocks.sendTest.mockResolvedValue({ sent: 0 });

    let permission: NotificationPermission = "denied";
    class MockNotification {
      static requestPermission = vi.fn(async () => permission);
    }
    Object.defineProperty(MockNotification, "permission", {
      configurable: true,
      get: () => permission,
    });
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: MockNotification,
    });
    Object.defineProperty(window, "PushManager", {
      configurable: true,
      value: class MockPushManager {},
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });

    const subscription = {
      endpoint: "https://push.example.test/subscription",
      expirationTime: null,
      toJSON: () => ({
        endpoint: "https://push.example.test/subscription",
        keys: { p256dh: "public-key", auth: "auth-key" },
      }),
    };
    const pushManager = {
      getSubscription: vi.fn(async () => null),
      subscribe: vi.fn(async () => subscription),
    };
    const registration = { pushManager };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn(async () => registration),
        ready: Promise.resolve(registration),
      },
    });

    Object.defineProperty(window, "__setNotificationPermission", {
      configurable: true,
      value: (next: NotificationPermission) => { permission = next; },
    });
    Object.defineProperty(window, "__pushSubscribe", {
      configurable: true,
      value: pushManager.subscribe,
    });
  });

  it("re-reads a denied permission on return and creates/saves a push subscription", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <PushNotificationsPanel userId="merchant-test" isPlatformOwner={false} />
      </QueryClientProvider>,
    );

    const toggle = await screen.findByRole("button", { name: /تفعيل الإشعارات/ });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(screen.queryByText(/إذن الإشعارات مرفوض/)).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(await screen.findByText(/إذن الإشعارات مرفوض/)).toBeInTheDocument();

    act(() => {
      (window as unknown as Window & { __setNotificationPermission: (value: NotificationPermission) => void })
        .__setNotificationPermission("granted");
      fireEvent(document, new Event("visibilitychange"));
    });

    await waitFor(() => {
      expect((window as Window & { __pushSubscribe: ReturnType<typeof vi.fn> }).__pushSubscribe)
        .toHaveBeenCalledWith(expect.objectContaining({
          userVisibleOnly: true,
          applicationServerKey: expect.any(Uint8Array),
        }));
      expect(mocks.saveSubscription).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          endpoint: "https://push.example.test/subscription",
        }),
      }));
    });

    expect(screen.queryByText(/إذن الإشعارات مرفوض/)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("الإشعارات مفعّلة على هذا الجهاز")).toBeInTheDocument();
    });

    act(() => {
      (window as Window & { __setNotificationPermission: (value: NotificationPermission) => void })
        .__setNotificationPermission("denied");
      fireEvent(document, new Event("visibilitychange"));
    });
    const deniedToggle = await screen.findByRole("button", { name: /تفعيل الإشعارات/ });
    await waitFor(() => expect(deniedToggle).toBeEnabled());
    expect(screen.queryByText("الإشعارات مفعّلة على هذا الجهاز")).not.toBeInTheDocument();
    expect(screen.getByText(/إذن الإشعارات مرفوض/)).toBeInTheDocument();
    queryClient.clear();
  });
});
