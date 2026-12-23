import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Layers, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const db = supabase as any;
const money = (n: number) => new Intl.NumberFormat("ar-EG-u-nu-latn", { maximumFractionDigits: 2 }).format(n) + " جنيه";

type PlanRow = { customer_limit: string; monthly_price: string };

// The three plans and their prices are rows in public.platform_plans, so the
// owner changes a number here instead of waiting for a code change.
export function PlatformPlansPanel() {
  const qc = useQueryClient();
  const plans = useQuery({
    queryKey: ["platform-plans-owner"],
    queryFn: async () => {
      const { data, error } = await db.from("platform_plans").select("*").order("sort_order");
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  const [rows, setRows] = useState<Record<string, PlanRow>>({});

  useEffect(() => {
    if (!plans.data) return;
    const next: Record<string, PlanRow> = {};
    for (const plan of plans.data) {
      next[plan.id] = { customer_limit: String(plan.customer_limit), monthly_price: String(plan.monthly_price) };
    }
    setRows(next);
  }, [plans.data]);

  const save = useMutation({
    mutationFn: async () => {
      for (const plan of plans.data ?? []) {
        const row = rows[plan.id];
        if (!row) continue;
        const limit = Number(row.customer_limit);
        const price = Number(row.monthly_price);
        if (!Number.isInteger(limit) || limit < 10) throw new Error(`سعة ${plan.name} لازم تكون 10 عملاء أو أكثر.`);
        if (!Number.isFinite(price) || price < 0) throw new Error(`سعر ${plan.name} غير صحيح.`);
        if (limit === Number(plan.customer_limit) && price === Number(plan.monthly_price)) continue;
        const { error } = await db
          .from("platform_plans")
          .update({ customer_limit: limit, monthly_price: price, updated_at: new Date().toISOString() })
          .eq("id", plan.id);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success("تم حفظ الباقات. الأسعار الجديدة تُطبق على الطلبات الجديدة.");
      void qc.invalidateQueries({ queryKey: ["platform-plans-owner"] });
      void qc.invalidateQueries({ queryKey: ["payment-v2-plans"] });
      void qc.invalidateQueries({ queryKey: ["merchant-platform-plans"] });
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : "تعذر حفظ الباقات"),
  });

  if (plans.isLoading) return <p className="text-sm text-muted-foreground">جارٍ تحميل الباقات...</p>;
  if (plans.error) return <div className="space-y-2 rounded-lg border border-destructive/30 p-3 text-sm text-destructive">
    <p>تعذر تحميل الباقات.</p>
    <Button type="button" variant="outline" onClick={() => void plans.refetch()}>إعادة المحاولة</Button>
  </div>;

  return <div className="space-y-3 rounded-xl border p-3">
    <div className="flex items-center gap-2 font-semibold"><Layers className="size-5" /> الباقات الثلاث</div>
    <p className="text-sm text-muted-foreground">سعر كل باقة يُحسب شهرًا واحدًا، والاشتراك السنوي يُدفع 12 شهرًا ويُخدم 13 شهرًا (12 شهر + شهر زيادة). العميل الإضافي فوق سعة الباقة يُحسب بسعر الباقة لكل عميل.</p>
    <div className="space-y-3">
      {(plans.data ?? []).map((plan: any) => {
        const row = rows[plan.id] ?? { customer_limit: String(plan.customer_limit), monthly_price: String(plan.monthly_price) };
        const limit = Number(row.customer_limit) || 0;
        const price = Number(row.monthly_price) || 0;
        const rate = limit > 0 ? price / limit : 0;
        return <div key={plan.id} className="grid gap-2 rounded-lg bg-muted/50 p-3 sm:grid-cols-4 sm:items-end">
          <div><p className="font-bold">{plan.name}</p><p className="text-xs text-muted-foreground">{plan.code}</p></div>
          <label className="space-y-1 text-xs">
            <span className="block text-muted-foreground">حد العملاء</span>
            <Input dir="ltr" type="number" min={10} step={1} inputMode="numeric" value={row.customer_limit} onChange={(event) => setRows((current) => ({ ...current, [plan.id]: { ...row, customer_limit: event.target.value } }))} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="block text-muted-foreground">السعر الشهري (جنيه)</span>
            <Input dir="ltr" type="number" min={0} step="0.01" inputMode="decimal" value={row.monthly_price} onChange={(event) => setRows((current) => ({ ...current, [plan.id]: { ...row, monthly_price: event.target.value } }))} />
          </label>
          <div className="text-xs text-muted-foreground">
            <p>العميل الإضافي: <strong className="text-foreground">{money(Math.round(rate * 100) / 100)}</strong> / شهر</p>
            <p>سنوي: <strong className="text-foreground">{money(price * 12)}</strong> · 12 شهر + شهر زيادة</p>
          </div>
        </div>;
      })}
    </div>
    <Button type="button" className="w-full" disabled={save.isPending || plans.isFetching} onClick={() => save.mutate()}>
      {save.isPending ? <Loader2 className="animate-spin" /> : <Layers />}
      حفظ الباقات
    </Button>
    <p className="text-xs text-muted-foreground">الاشتراكات القائمة تحتفظ بحدودها وأسعارها الحالية، وتنتقل لسعر الباقة عند أول تجديد أو اشتراك جديد.</p>
  </div>;
}
