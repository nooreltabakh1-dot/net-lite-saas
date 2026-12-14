import { Link } from "@tanstack/react-router";
import { CalendarDays, Clock3, Store, Users } from "lucide-react";
import { Card, Pill } from "@/components/app/common";

type MerchantSubscription = {
  starts_at?: string | null;
  trial_started_at?: string | null;
  ends_at?: string | null;
  trial_ends_at?: string | null;
  customer_limit?: number | null;
} | null;

export type PlatformMerchantCardData = {
  id: string;
  business_name: string;
  slug: string;
  online: boolean;
  subscription_state: "subscribed" | "unsubscribed" | "expired";
  status: string;
  created_at?: string | null;
  last_seen_at?: string | null;
  customer_count: number;
  subscription: MerchantSubscription;
};

const date = (value?: string | null) => value ? new Date(value).toLocaleDateString("ar-EG") : "—";
const dateTime = (value?: string | null) => value ? new Date(value).toLocaleString("ar-EG") : "—";
const duration = (start?: string | null, end?: string | null) => start && end
  ? Math.max(0, Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 86_400_000)) + " يوم"
  : "—";

export function PlatformMerchantCard({ merchant }: { merchant: PlatformMerchantCardData }) {
  const subscription = merchant.subscription;
  const online = merchant.online;

  return (
    <Card className="h-full p-0">
      <Link
        to="/platform/tenants/$tenantId"
        params={{ tenantId: merchant.id }}
        className="block h-full space-y-3 rounded-xl p-4 text-start outline-none transition-colors hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`فتح ملف ${merchant.business_name}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Store className="size-5" /></span>
            <div className="min-w-0">
              <h2 className="truncate font-bold">{merchant.business_name}</h2>
              <p className="truncate text-xs text-muted-foreground" dir="ltr">{merchant.slug}</p>
            </div>
          </div>
          <Pill tone={online ? "success" : "muted"}>{online ? "متصل" : "غير متصل"}</Pill>
        </div>
        <div className="flex flex-wrap gap-2">
          <Pill tone={merchant.subscription_state === "subscribed" ? "success" : merchant.subscription_state === "expired" ? "destructive" : "muted"}>
            {merchant.subscription_state === "subscribed" ? "مشترك" : merchant.subscription_state === "expired" ? "منتهي" : "غير مشترك"}
          </Pill>
          <Pill tone={merchant.status === "active" ? "success" : merchant.status === "suspended" ? "destructive" : "warning"}>
            {merchant.status === "active" ? "نشاط فعال" : merchant.status === "suspended" ? "النشاط موقوف" : merchant.status === "trial" ? "تجريبي" : merchant.status}
          </Pill>
        </div>
        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
          <div className="flex items-center gap-2 text-muted-foreground"><CalendarDays className="size-4 shrink-0" /> التسجيل: {date(merchant.created_at)}</div>
          <div className="flex items-center gap-2 text-muted-foreground"><Users className="size-4 shrink-0" /> العملاء: <strong className="text-foreground">{merchant.customer_count}</strong></div>
          <div className="flex items-center gap-2 text-muted-foreground"><Clock3 className="size-4 shrink-0" />{online ? "آخر ظهور: الآن" : "آخر ظهور: " + dateTime(merchant.last_seen_at)}</div>
          <div className="text-muted-foreground">مدة الاشتراك: <strong className="text-foreground">{duration(subscription?.starts_at ?? subscription?.trial_started_at, subscription?.ends_at ?? subscription?.trial_ends_at)}</strong></div>
          <div className="text-muted-foreground">انتهاء الاشتراك: <strong className="text-foreground">{date(subscription?.ends_at ?? subscription?.trial_ends_at)}</strong></div>
          <div className="text-muted-foreground">سعة الاشتراك: <strong className="text-foreground">{subscription?.customer_limit ? subscription.customer_limit + " عميل" : "—"}</strong></div>
        </div>
        <div className="border-t pt-3 text-xs text-primary">عرض تفاصيل التاجر ←</div>
      </Link>
    </Card>
  );
}
