import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Loader2, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Num } from "./common";
import { FAMILY_GROUP_CAPACITY_GB } from "./group-utils";
import { familyLineDirectoryQuery } from "@/lib/data";
import { saveGroup } from "@/lib/actions";
import { filterFamilyLines } from "@/lib/search";
import { cn } from "@/lib/utils";

export function FamilyLinePicker({ value, onChange, allowNew = true }: { value: string; onChange: (v: string) => void; allowNew?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { data: lines = [], isLoading, error } = useQuery(familyLineDirectoryQuery());
  const qc = useQueryClient();
  // A merchant adding their first customer has no family lines yet. The empty
  // state on the lines page promises the line is created when the number is
  // typed here, so typing a new number registers it instead of refusing it.
  const createLine = useMutation({
    mutationFn: (number: string) =>
      saveGroup(null, { group_number: number, name: "", kind: "family", expiry_date: null, my_etisalat_number: "", notes: "" }),
    onSuccess: async (_result, number) => {
      await qc.invalidateQueries({ queryKey: ["family-lines"] });
      onChange(number);
      setOpen(false);
      setQuery("");
      toast.success(`تم تسجيل خط العيلة ${number}`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر تسجيل خط العيلة. حاول مرة أخرى."),
  });
  const selected = lines.find((line) => line.group_number === value);
  const results = useMemo(() => filterFamilyLines(lines, query), [lines, query]);
  const typed = query.trim();
  const canUseNew = allowNew && typed.replace(/\D/g, "").length >= 3 && !lines.some((line) => line.group_number === typed);

  function choose(number: string) {
    onChange(number);
    setOpen(false);
    setQuery("");
  }

  function useNewNumber() {
    const number = typed.replace(/\D/g, "");
    if (!number || createLine.isPending) return;
    createLine.mutate(number);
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
            <button
              type="button"
              onClick={useNewNumber}
              disabled={createLine.isPending}
              className="flex w-full items-center gap-2 border-t px-3 py-2 text-start text-sm hover:bg-muted disabled:opacity-60"
            >
              {createLine.isPending ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Plus className="size-4 shrink-0 text-muted-foreground" />}
              <span>{createLine.isPending ? "جارٍ تسجيل الرقم..." : "تسجيل واستخدام رقم جديد:"} <Num>{typed}</Num></span>
            </button>
          )}
        </div>
      </PopoverContent>
      </Popover>
      {value && !selected && !isLoading && !createLine.isPending ? (
        <p className="mt-1 text-xs text-muted-foreground">
          الرقم <Num>{value}</Num> هيتسجل في خطوط العيلة أول ما تحفظ.
        </p>
      ) : null}
    </>
  );
}
