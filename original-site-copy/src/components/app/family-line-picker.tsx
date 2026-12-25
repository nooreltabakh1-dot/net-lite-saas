import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, ChevronDown, ExternalLink, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Num } from "./common";
import { FAMILY_GROUP_CAPACITY_GB } from "./group-utils";
import { familyLineDirectoryQuery } from "@/lib/data";
import { filterFamilyLines } from "@/lib/search";
import { cn } from "@/lib/utils";

export function FamilyLinePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data: lines = [], isLoading, error, refetch } = useQuery(familyLineDirectoryQuery());
  // Lines are created on the خطوط العائلة page, never from here. The picker
  // refreshes when the merchant comes back from that page in another tab.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") void refetch(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refetch]);

  const selected = lines.find((line) => line.group_number === value);
  const results = useMemo(() => filterFamilyLines(lines, query), [lines, query]);

  function choose(number: string) {
    onChange(number);
    setOpen(false);
    setQuery("");
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          className="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-input bg-card px-3 text-start shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <span className="flex min-w-0 items-center gap-2">
            {value ? (
              <>
                <span className="truncate text-sm font-medium">{selected?.name || "بدون اسم"}</span>
                <Num className="shrink-0 text-xs text-muted-foreground">{value}</Num>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">— اختر خط عيلة —</span>
            )}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
        {error ? (
          <p className="border-b px-3 py-2 text-xs text-destructive">تعذر تحميل خطوط العائلة المسجلة. أغلق القائمة وحاول مرة أخرى.</p>
        ) : null}
        <div className="border-b p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && results.length) {
                  e.preventDefault();
                  choose(results[0].group_number);
                }
              }}
              placeholder="ابحث برقم الخط أو اسم صاحبه..."
              className="h-9 ps-8 text-sm"
            />
          </div>
        </div>
        <div role="listbox" className="max-h-64 overflow-y-auto py-1">
          {isLoading ? (
            <p className="px-3 py-4 text-center text-sm text-muted-foreground">جارٍ التحميل...</p>
          ) : results.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-muted-foreground">
              {lines.length ? "لا يوجد خط مطابق" : "لا توجد خطوط عيلة مسجلة بعد"}
            </p>
          ) : (
            results.map((line) => {
              const capacity = Number(line.capacity_gb) > 0 ? Number(line.capacity_gb) : FAMILY_GROUP_CAPACITY_GB;
              const remaining = line.allocated_gb === null ? null : capacity - Number(line.allocated_gb);
              const limit = line.customer_limit ?? null;
              const full = limit !== null && line.active_lines >= limit;
              return (
                <button
                  key={line.group_number}
                  type="button"
                  role="option"
                  aria-selected={line.group_number === value}
                  onClick={() => choose(line.group_number)}
                  className={cn("flex w-full items-center justify-between gap-2 px-3 py-2 text-start hover:bg-muted", line.group_number === value && "bg-muted/60")}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{line.name || "بدون اسم"}</span>
                    <Num className="shrink-0 text-xs text-muted-foreground">{line.group_number}</Num>
                    {line.kind === "emerald" && <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Emerald</span>}
                    {line.group_number === value && <Check className="size-3.5 shrink-0 text-primary" />}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    {remaining !== null && (
                      <span className={cn("text-xs", remaining < 0 ? "text-destructive" : "text-muted-foreground")}>
                        متبقي <Num>{remaining}</Num> جيجا
                      </span>
                    )}
                    {limit !== null && (
                      <span className={cn("text-xs", full ? "font-semibold text-destructive" : "text-muted-foreground")}>
                        <Num>{line.active_lines}</Num> من <Num>{limit}</Num> عميل
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          )}
          {!lines.length && !isLoading ? (
            <div className="border-t px-3 py-2">
              <p className="text-xs text-muted-foreground">مفيش خطوط عيلة مسجلة لسه. اعمل الخط الأول من صفحة خطوط العائلة، وارجع للتاب ده واختاره.</p>
              <Link
                to="/groups"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
              >
                <ExternalLink className="size-3.5" /> افتح خطوط العائلة
              </Link>
            </div>
          ) : null}
        </div>
      </PopoverContent>
      </Popover>
      {selected && selected.customer_limit != null && Number(selected.active_lines) >= Number(selected.customer_limit) ? (
        <p className="mt-1 rounded-lg border border-destructive/30 bg-destructive-soft px-2 py-1.5 text-xs text-destructive">
          الخط ده وصل للعدد اللي حددته: <Num>{selected.active_lines}</Num> من <Num>{selected.customer_limit}</Num> عميل.
          تقدر تكمل، بس راجع العدد أو زوّد الحد من صفحة خطوط العائلة.
        </p>
      ) : null}
      {value && !selected && !isLoading ? (
        <p className="mt-1 text-xs text-destructive">
          الرقم <Num>{value}</Num> مش مسجل في خطوط العائلة. سجّله هناك الأول، وبعدين اختاره من القائمة.
        </p>
      ) : null}
    </>
  );
}
