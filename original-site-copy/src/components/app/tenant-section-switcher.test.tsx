import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TenantSectionSwitcher } from "@/components/app/tenant-section-switcher";

describe("TenantSectionSwitcher owner mode", () => {
  it("keeps the linked-account trigger and sheet without loading merchant sections", () => {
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
});
