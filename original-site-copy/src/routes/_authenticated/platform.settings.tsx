import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Bell, CheckCircle2, RefreshCw, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";
import { Card, ErrorBox, Loading } from "@/components/app/common";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

export const Route = createFileRoute("/_authenticated/platform/settings")({
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
  },
  head: () => ({ meta: [{ title: "إعدادات المنصة | إدارة المنصة" }] }),
  component: PlatformSettings,
});

const db = supabase as any;
const QUERY_KEY = ["platform-owner-notification-preferences"];
const categories = [
  { key: "merchant_application", label: "طلبات انضمام التجار", description: "تنبيه عند وصول طلب انضمام جديد للمنصة." },
  { key: "subscription_request", label: "طلبات الاشتراك والتجديد", description: "تنبيه عند إرسال طلب اشتراك أو تجديد أو ترقية." },
  { key: "capacity_request", label: "طلبات زيادة السعة", description: "تنبيه عند طلب تاجر زيادة الحد المسموح للعملاء." },
  { key: "payment_proof", label: "إثباتات الدفع", description: "تنبيه عند إرسال إثبات دفع يحتاج مراجعة." },
  { key: "problem_report", label: "بلاغات الدعم الفني", description: "تنبيه عند إرسال تاجر بلاغًا جديدًا." },
] as const;
type Category = typeof categories[number]["key"];

function PlatformSettings() {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const { data: userResult, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      const userId = userResult.user?.id;
      if (!userId) throw new Error("انتهت جلسة تسجيل الدخول. سجّل الدخول مرة أخرى.");
      const [preferences, devices] = await Promise.all([
        db.from("notification_preferences").select("id,category,enabled")
          .eq("user_id", userId).is("tenant_id", null),
        db.from("push_subscriptions").select("id", { count: "exact", head: true })
          .eq("user_id", userId).is("tenant_id", null).eq("enabled", true),
      ]);
      if (preferences.error) throw preferences.error;
      if (devices.error) throw devices.error;
      const values: Record<string, boolean> = {};
      for (const item of categories) values[item.key] = true;
      for (const row of preferences.data ?? []) {
        if (row.category in values) values[row.category] = row.enabled;
      }
      return { userId, preferences: values as Record<Category, boolean>, activeDevices: devices.count ?? 0 };
    },
  });

  const updatePreference = useMutation({
    mutationFn: async ({ userId, category, enabled }: { userId: string; category: Category; enabled: boolean }) => {
      const lookup = await db.from("notification_preferences").select("id")
        .eq("user_id", userId).is("tenant_id", null).eq("category", category).maybeSingle();
      if (lookup.error) throw lookup.error;
      if (lookup.data?.id) {
        const result = await db.from("notification_preferences")
          .update({ enabled, updated_at: new Date().toISOString() })
          .eq("id", lookup.data.id).eq("user_id", userId).select("id").maybeSingle();
        if (result.error) throw result.error;
        if (!result.data) throw new Error("لم يتم حفظ التفضيل. حدّث الصفحة وحاول مرة أخرى.");
      } else {
        const result = await db.from("notification_preferences").insert({
          user_id: userId, tenant_id: null, category, enabled,
        });
        if (result.error) {
          if (result.error.code !== "23505") throw result.error;
          const retryLookup = await db.from("notification_preferences").select("id")
            .eq("user_id", userId).is("tenant_id", null).eq("category", category).maybeSingle();
          if (retryLookup.error || !retryLookup.data?.id) throw result.error;
          const retry = await db.from("notification_preferences").update({ enabled })
            .eq("id", retryLookup.data.id).eq("user_id", userId).select("id").maybeSingle();
          if (retry.error) throw retry.error;
          if (!retry.data) throw new Error("لم يتم حفظ التفضيل. حدّث الصفحة وحاول مرة أخرى.");
        }
      }
      return { category, enabled };
    },
    onMutate: async ({ category, enabled }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<any>(QUERY_KEY);
      if (previous) queryClient.setQueryData(QUERY_KEY, {
        ...previous, preferences: { ...previous.preferences, [category]: enabled },
      });
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(QUERY_KEY, context.previous);
      toast.error(error instanceof Error ? error.message : "تعذر حفظ إعداد التنبيه.");
    },
    onSuccess: () => toast.success("تم حفظ إعداد التنبيه."),
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  if (settings.isLoading) return <Loading label="جارٍ تحميل إعدادات حساب المالك..." />;
  if (settings.error) return <ErrorBox error={settings.error} onRetry={() => void settings.refetch()} />;
  const data = settings.data;

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/platform" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground"><ArrowRight className="size-3" /> الرئيسية</Link>
          <h1 className="text-2xl font-bold">إعدادات المنصة</h1>
          <p className="mt-1 text-sm text-muted-foreground">تفضيلات الإشعارات الخاصة بحساب مالك المنصة الوحيد. لا تؤثر هذه الإعدادات على إشعارات التجار.</p>
        </div>
        <Button variant="outline" size="icon" onClick={() => void settings.refetch()} aria-label="تحديث"><RefreshCw className="size-4" /></Button>
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="size-5" /></span>
          <div><p className="font-semibold">إعدادات حساب المالك فقط</p><p className="text-xs text-muted-foreground">تُحفظ التفضيلات على حسابك ولا يمكن للتجار الاطلاع عليها أو تعديلها.</p></div>
        </div>
        <p className="text-xs text-muted-foreground">أجهزة الإشعارات المفعّلة: {data.activeDevices.toLocaleString("ar-EG-u-nu-latn")}</p>
      </Card>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="font-semibold">إدارة إشعارات الموبايل والأجهزة</p>
          <p className="mt-1 text-xs text-muted-foreground">من إعدادات الحساب يمكنك تفعيل الإشعارات على هذا الجهاز، إرسال إشعار تجريبي، ومراجعة آخر التنبيهات الخاصة بالمالك.</p>
        </div>
        <Link to="/settings" className="inline-flex h-9 items-center justify-center rounded-md border px-3 text-sm font-medium transition-colors hover:bg-accent">فتح إعدادات الحساب</Link>
      </Card>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Bell className="size-5" /> إشعارات المنصة</h2>
        {categories.map((item) => (
          <Card key={item.key} className="flex items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="font-semibold">{item.label}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.description}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-xs text-muted-foreground">{data.preferences[item.key] ? "مفعّل" : "متوقف"}</span>
              <Switch
                checked={data.preferences[item.key]}
                disabled={updatePreference.isPending}
                onCheckedChange={(enabled) => updatePreference.mutate({ userId: data.userId, category: item.key, enabled })}
                aria-label={item.label}
              />
            </div>
          </Card>
        ))}
      </section>
      <p className="text-xs leading-5 text-muted-foreground">عند عدم وجود تفضيل محفوظ، تظل الإشعارات مفعّلة افتراضيًا. إيقاف إشعار هنا يمنع إرسال Push لهذا النوع إلى حساب المالك، مع بقاء سجل الإشعار داخل صندوق الإشعارات.</p>
    </div>
  );
}
