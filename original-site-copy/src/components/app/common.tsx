import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search, Loader2, Inbox, Crown, Info } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { PaymentState } from "@/lib/rules";

export function PageHeader({ title, subtitle, action, icon }: { title: string; subtitle?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight md:text-3xl">
          {icon}
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [inputValue, setInputValue] = useState(value);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setInputValue(value);
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
  }, [value]);

  useEffect(() => () => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
  }, []);

  const handleChange = (nextValue: string) => {
    setInputValue(nextValue);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      onChange(nextValue.trim().length <= 1 ? "" : nextValue);
    }, 300);
  };

  return (
    <div className="nl-search-box relative">
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={inputValue}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={placeholder ?? "ابحث بالاسم أو أي رقم..."}
        className="nl-search-input ps-10"
        inputMode="search"
      />
    </div>
  );
}

export function Loading({ label = "جارٍ التحميل..." }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" />
      {label}
    </div>
  );
}

export function SectionLoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div
      aria-label="جارٍ تحميل بيانات القسم"
      aria-busy="true"
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
    >
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="rounded-2xl border bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between gap-3">
            <span className="h-4 w-2/5 animate-pulse rounded-full bg-muted" />
            <span className="h-6 w-16 animate-pulse rounded-full bg-muted" />
          </div>
          <div className="mt-4 space-y-2">
            <span className="block h-3 w-3/4 animate-pulse rounded-full bg-muted" />
            <span className="block h-3 w-1/2 animate-pulse rounded-full bg-muted" />
          </div>
          <div className="mt-4 flex gap-2">
            <span className="h-8 w-20 animate-pulse rounded-lg bg-muted" />
            <span className="h-8 w-24 animate-pulse rounded-lg bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="nl-liquid-card flex flex-col items-center justify-center rounded-2xl border border-dashed bg-card px-6 py-12 text-center">
      <Inbox className="mb-3 size-8 text-muted-foreground" />
      <p className="font-semibold">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : "حدث خطأ أثناء التحميل";
  return (
    <div className="rounded-2xl border border-destructive/30 bg-destructive-soft p-4 text-sm text-destructive">
      {msg}
      {onRetry && (
        <button onClick={onRetry} className="ms-3 font-semibold underline">
          إعادة المحاولة
        </button>
      )}
    </div>
  );
}

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("nl-unified-card nl-liquid-card rounded-2xl border bg-card p-4 text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.03)]", className)} {...rest}>
      {children}
    </div>
  );
}

export function Num({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("num", className)}>{children}</span>;
}

type Tone = "success" | "warning" | "destructive" | "info" | "muted" | "dark";
const TONES: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  destructive: "bg-destructive-soft text-destructive",
  info: "bg-info-soft text-info",
  muted: "bg-muted text-muted-foreground",
  dark: "bg-primary text-primary-foreground",
};

export function Pill({ tone = "muted", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", TONES[tone], className)}>
      {children}
    </span>
  );
}

export function PaymentBadge({ state }: { state: PaymentState }) {
  if (state === "overdue") return <Pill tone="destructive">متأخر</Pill>;
  if (state === "pending") return <Pill tone="warning">بانتظار الدفع</Pill>;
  if (state === "paid") return <Pill tone="success">مدفوع</Pill>;
  return <Pill tone="muted">بدون فواتير</Pill>;
}

export function CustomerStatusBadge({ status }: { status: string }) {
  if (status === "reserved") return <Pill tone="info">محجوز</Pill>;
  if (status === "archived") return <Pill tone="muted">مؤرشف</Pill>;
  return <Pill tone="success">نشط</Pill>;
}

export function VipCrown({ className }: { className?: string }) {
  return <Crown className={cn("size-4 text-vip", className)} aria-label="VIP" />;
}

export async function copyText(text: string, success = "تم النسخ") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(success);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const okCopy = document.execCommand("copy");
    ta.remove();
    if (okCopy) toast.success(success);
    else toast.error("تعذر النسخ");
  }
}

export function Field({ label, children, hint, info }: { label: string; children: ReactNode; hint?: string; info?: string }) {
  const [infoOpen, setInfoOpen] = useState(false);
  return (
    <label className="block space-y-1.5">
      <span className="flex items-center gap-1.5 text-sm font-medium">
        {label}
        {info && (
          <span className="relative inline-flex">
            <button
              type="button"
              aria-label={`معلومات عن ${label}`}
              aria-expanded={infoOpen}
              onClick={(event) => { event.preventDefault(); event.stopPropagation(); setInfoOpen((open) => !open); }}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Info className="size-4" />
            </button>
            {infoOpen && (
              <span role="status" className="absolute start-0 top-7 z-50 w-64 max-w-[80vw] rounded-lg border bg-popover p-3 text-xs font-normal leading-5 text-popover-foreground shadow-lg">
                {info}
              </span>
            )}
          </span>
        )}
      </span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; count?: number; icon?: ReactNode }[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeButtonRef = useRef<HTMLButtonElement>(null);
  const [indicatorPosition, setIndicatorPosition] = useState<{ right: number; width: number } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const activeButton = activeButtonRef.current;
    if (!container || !activeButton) {
      setIndicatorPosition(null);
      return;
    }

    const updatePosition = () => {
      const containerRect = container.getBoundingClientRect();
      const buttonRect = activeButton.getBoundingClientRect();
      const borderRight = Number.parseFloat(window.getComputedStyle(container).borderRightWidth) || 0;
      setIndicatorPosition({
        right: Math.max(0, containerRect.right - borderRight - buttonRect.right),
        width: buttonRect.width,
      });
    };

    updatePosition();
    const resizeObserver = new ResizeObserver(updatePosition);
    resizeObserver.observe(container);
    resizeObserver.observe(activeButton);
    container.addEventListener("scroll", updatePosition, { passive: true });
    window.addEventListener("resize", updatePosition);

    return () => {
      resizeObserver.disconnect();
      container.removeEventListener("scroll", updatePosition);
      window.removeEventListener("resize", updatePosition);
    };
  }, [value, options]);

  return (
    <div ref={containerRef} data-nl-segmented="true" className="relative isolate flex gap-1 overflow-x-auto rounded-2xl bg-muted p-1 [scrollbar-width:none]">
      {options.length > 0 && (
        <span
          aria-hidden="true"
          className="nl-segmented-indicator"
          style={{
            right: indicatorPosition?.right ?? 0,
            width: indicatorPosition?.width ?? 0,
            opacity: indicatorPosition ? 1 : 0,
          }}
        />
      )}
      {options.map((o) => (
        <button
          key={o.value}
          ref={value === o.value ? activeButtonRef : undefined}
          type="button"
          data-nl-segmented-active={value === o.value ? "true" : "false"}
          onClick={() => onChange(o.value)}
          className={cn(
            "relative z-10 flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors",
            value === o.value ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.icon && <span className="me-1.5 inline-flex shrink-0 items-center">{o.icon}</span>}
          {o.label}
          {o.count !== undefined && <span className="ms-1 text-xs opacity-70">({o.count})</span>}
        </button>
      ))}
    </div>
  );
}
