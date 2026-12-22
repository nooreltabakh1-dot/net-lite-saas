import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Num } from "./common";
import { FAMILY_GROUP_CAPACITY_GB } from "./group-utils";
import { familyLineDirectoryQuery } from "@/lib/data";
import { filterFamilyLines } from "@/lib/search";
import { cn } from "@/lib/utils";

export function FamilyLinePicker({ value, onChange, allowNew = true }: { value: string; onChange: (v: string) => void; allowNew?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data: lines = [], isLoading, error } = useQuery(familyLineDirectoryQuery());
  const selected = lines.find((line) => line.group_number === value);
  const results = useMemo(() => filterFamilyLines(lines, query), [lines, query]);
  const typed = query.trim();
  const canUseNew = allowNew && typed.replace(/\D/g, "").length >= 3 && !lines.some((line) => line.group_number === typed);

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
              const remaining = line.allocated_gb === null ? null : FAMILY_GROUP_CAPACITY_GB - Number(line.allocated_gb);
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
                  {remaining !== null && (
                    <span className={cn("shrink-0 text-xs", remaining < 0 ? "text-destructive" : "text-muted-foreground")}>
                      متبقي <Num>{remaining}</Num> جيجا
                    </span>
                  )}
                </button>
              );
            })
          )}
          {canUseNew && (
            <button type="button" onClick={() => choose(typed)} className="flex w-full items-center gap-2 border-t px-3 py-2 text-start text-sm hover:bg-muted">
              <Plus className="size-4 shrink-0 text-muted-foreground" />
              <span>استخدام رقم جديد: <Num>{typed}</Num></span>
            </button>
          )}
        </div>
      </PopoverContent>
      </Popover>
      {value && !selected && !isLoading ? (
        <p className="mt-1 text-xs text-destructive">
          الرقم <Num>{value}</Num> مش مسجل في قسم خطوط العيلة. سجّله هناك الأول، أو اختار رقمًا من القائمة.
        </p>
      ) : null}
    </>
  );
}
