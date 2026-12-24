import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { supabaseMock } = vi.hoisted(() => {
  const createQuery = () => {
    const query: Record<string, any> = {};
    query.select = vi.fn(() => query);
    query.eq = vi.fn(() => query);
    query.in = vi.fn(() => query);
    query.order = vi.fn(() => query);
    query.limit = vi.fn(async () => ({ data: [], error: null }));
    return query;
  };

  return {
    supabaseMock: {
      auth: {
        getUser: vi.fn(async () => ({ data: { user: { id: "merchant-1" } }, error: null })),
        refreshSession: vi.fn(async () => ({ data: {}, error: null })),
      },
      rpc: vi.fn(async () => ({ data: "tenant-1", error: null })),
      from: vi.fn(() => createQuery()),
    },
  };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: supabaseMock }));

import { TenantSectionSwitcher } from "@/components/app/tenant-section-switcher";

describe("TenantSectionSwitcher", () => {
  it("keeps the linked-account trigger and sheet without loading merchant sections in owner mode", () => {
    const queryClient = new QueryClient();
    const onOpenLinkedAccounts = vi.fn();

    render(
      <QueryClientProvider client={queryClient}>
        <TenantSectionSwitcher
          enabled={false}
          trigger={<span>الحسابات</span>}
          onOpenLinkedAccounts={onOpenLinkedAccounts}
        >
          <div>محتوى الحسابات المرتبطة</div>
        </TenantSectionSwitcher>
      </QueryClientProvider>,
    );

    expect(screen.getByText("محتوى الحسابات المرتبطة")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "الحسابات المرتبطة" }));
    expect(onOpenLinkedAccounts).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("جارٍ تحميل الأقسام...")).not.toBeInTheDocument();
  });

  it("closes the animated section menu when the user interacts outside it", async () => {
    const queryClient = new QueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <TenantSectionSwitcher trigger={<span>التبديل</span>} onOpenLinkedAccounts={vi.fn()} />
      </QueryClientProvider>,
    );

    const trigger = screen.getByRole("button", { name: "تبديل القسم والحسابات المرتبطة" });
    expect(trigger.parentElement).toHaveClass("inline-flex", "w-fit");
    expect(trigger).toHaveClass("nl-tenant-section-trigger");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = await screen.findByRole("group", { name: "خيارات التبديل" });
    expect(menu).toHaveAttribute("data-state", "open");
    expect(menu).toHaveClass("fixed", "bg-background");
    expect(menu).not.toHaveClass("bg-background/90");
    expect(menu.style.top).toBe("-10px");
    expect(menu.parentElement).toBe(document.body);

    fireEvent.pointerDown(document.body);
    expect(screen.getByLabelText("خيارات التبديل", { selector: '[role="group"]' })).toHaveAttribute("data-state", "closed");
  });

  it("switches to the other section and refreshes the session token before reloading", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["tenant-activity-sections"], {
      activeId: "tenant-1",
      sections: [
        { id: "tenant-1", name: "قسم اتصالات", slug: "etisalat-main" },
        { id: "tenant-2", name: "قسم وي", slug: "we-main" },
      ],
      requests: [],
    });

    render(
      <QueryClientProvider client={queryClient}>
        <TenantSectionSwitcher trigger={<span>التبديل</span>} onOpenLinkedAccounts={vi.fn()} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "تبديل القسم والحسابات المرتبطة" }));
    fireEvent.click(await screen.findByRole("button", { name: "التبديل إلى WE" }));

    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("set_current_tenant", { p_tenant_id: "tenant-2" }),
    );
    // The access token carries the section id, so the switch is only complete once
    // the token has been refreshed with the section the merchant just chose.
    await waitFor(() => expect(supabaseMock.auth.refreshSession).toHaveBeenCalled());
  });

  it("does not dismiss the menu when the pointer interaction starts inside it", async () => {
    const queryClient = new QueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <TenantSectionSwitcher trigger={<span>التبديل</span>} onOpenLinkedAccounts={vi.fn()} />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "تبديل القسم والحسابات المرتبطة" }));
    const menu = await screen.findByRole("group", { name: "خيارات التبديل" });
    fireEvent.pointerDown(menu);
    expect(menu).toHaveAttribute("data-state", "open");
  });
});
