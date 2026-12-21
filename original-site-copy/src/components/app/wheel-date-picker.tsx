import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  WHEEL_ITEM_HEIGHT,
  WHEEL_VISIBLE_ROWS,
  centerScrollTop,
  clampDay,
  daysInMonth,
  defaultWheelDate,
  isDisabledDay,
  parseIsoDate,
  snapIndex,
  stepIndex,
  toIsoDate,
  wheelPad,
  wheelYearRange,
  type WheelDate,
} from "@/lib/wheel-date";

type WheelColumnProps = {
  label: string;
  ariaLabel: string;
  count: number;
  index: number;
  disabledIndex?: (index: number) => boolean;
  onIndexChange: (index: number) => void;
  renderValue?: (index: number) => string | number;
};

/**
 * One column of the wheel: a snapping scroll list whose middle row is the chosen value.
 * Touch and trackpad scroll it natively, the mouse wheel steps it, and the keyboard moves it
 * one row at a time, so the same control works with a finger, a mouse and a keyboard.
 */
function WheelColumn({ label, ariaLabel, count, index, disabledIndex, onIndexChange, renderValue }: WheelColumnProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const settleTimer = useRef<number | null>(null);
  const indexRef = useRef(index);
  const [active, setActive] = useState(index);
  indexRef.current = index;

  const rowHeight = WHEEL_ITEM_HEIGHT;
  const pad = wheelPad(WHEEL_VISIBLE_ROWS, rowHeight);
  const height = rowHeight * WHEEL_VISIBLE_ROWS;

  const scrollToIndex = useCallback(
    (next: number, smooth: boolean) => {
      const node = listRef.current;
      if (!node) return;
      const top = centerScrollTop(next, rowHeight);
      if (Math.abs(node.scrollTop - top) < 1) return;
      if (typeof node.scrollTo === "function") {
        node.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
      } else {
        node.scrollTop = top;
      }
    },
    [rowHeight],
  );

  // Land on the current value whenever the column opens or the value changes from outside.
  useEffect(() => {
    scrollToIndex(index, false);
  }, [index, scrollToIndex]);

  const settle = useCallback(
    (next: number) => {
      setActive(next);
      if (next !== indexRef.current) onIndexChange(next);
      scrollToIndex(next, true);
    },
    [onIndexChange, scrollToIndex],
  );

  const handleScroll = useCallback(() => {
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      const node = listRef.current;
      if (!node) return;
      const next = snapIndex(node.scrollTop, rowHeight, count);
      settle(next);
    }, 90);
  }, [count, rowHeight, settle]);

  // A mouse wheel steps the wheel one row at a time instead of free-scrolling the list.
  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      const next = stepIndex(indexRef.current, event.deltaY > 0 ? 1 : -1, count);
      settle(next);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [count, settle]);

  useEffect(() => () => {
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
  }, []);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 };
    if (event.key in moves) {
      event.preventDefault();
      settle(stepIndex(indexRef.current, moves[event.key], count));
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      settle(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      settle(count - 1);
    }
  };

  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-center text-xs font-medium text-muted-foreground">{label}</p>
      <div className="relative" style={{ height }}>
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-0 h-10 -translate-y-1/2 rounded-xl border border-primary/30 bg-primary/10" aria-hidden="true" />
        <div
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          aria-activedescendant={undefined}
          tabIndex={0}
          onScroll={handleScroll}
          onKeyDown={onKeyDown}
          className="relative z-10 h-full snap-y snap-mandatory overflow-y-scroll overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          style={{ paddingTop: pad, paddingBottom: pad }}
        >
          {Array.from({ length: count }, (_, i) => {
            const disabled = disabledIndex ? disabledIndex(i) : false;
            const selected = i === active;
            return (
              <div
                key={i}
                role="option"
                aria-selected={selected}
                aria-disabled={disabled || undefined}
                className={cn(
                  "flex snap-center items-center justify-center text-lg tabular-nums transition-opacity",
                  disabled ? "text-muted-foreground/30" : selected ? "font-bold text-foreground" : "text-muted-foreground/70",
                )}
                style={{ height: rowHeight }}
              >
                {renderValue ? renderValue(i) : i + 1}
              </div>
            );
          })}
        </div>
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-8 bg-gradient-to-b from-card to-transparent" aria-hidden="true" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-8 bg-gradient-to-t from-card to-transparent" aria-hidden="true" />
      </div>
    </div>
  );
}

export type WheelDatePickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: string;
  onCommit: (iso: string) => void;
  min?: string | null;
  max?: string | null;
  title?: string;
};

/**
 * Day / month / year wheel. Right column is the day, middle the month, left the year,
 * matching the right-to-left layout of the app. Picking writes the same ISO value the
 * native date input stored; cancelling keeps the old value.
 */
export function WheelDatePicker({ open, onOpenChange, value, onCommit, min, max, title = "اختيار التاريخ" }: WheelDatePickerProps) {
  const [draft, setDraft] = useState<WheelDate>(() => parseIsoDate(value) ?? defaultWheelDate(min, max));
  const years = useMemo(() => wheelYearRange(min, max), [min, max]);

  useEffect(() => {
    if (!open) return;
    setDraft(parseIsoDate(value) ?? defaultWheelDate(min, max));
  }, [open, value, min, max]);

  const lastDay = daysInMonth(draft.y, draft.m);
  const day = clampDay(draft.y, draft.m, draft.d);
  const yearCount = years.to - years.from + 1;

  const setDay = (index: number) => setDraft((d) => ({ ...d, d: clampDay(d.y, d.m, index + 1) }));
  const setMonth = (index: number) => setDraft((d) => ({ ...d, m: index + 1, d: clampDay(d.y, index + 1, d.d) }));
  const setYear = (index: number) => setDraft((d) => ({ ...d, y: years.from + index, d: clampDay(years.from + index, d.m, d.d) }));

  const commit = () => {
    const iso = toIsoDate({ y: draft.y, m: draft.m, d: day });
    onCommit(iso);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div dir="rtl" className="flex items-start gap-2">
          <WheelColumn
            label="أيام"
            ariaLabel="أيام الشهر"
            count={lastDay}
            index={day - 1}
            disabledIndex={(i) => isDisabledDay(draft.y, draft.m, i + 1, min, max)}
            onIndexChange={setDay}
          />
          <WheelColumn label="شهر" ariaLabel="الشهر" count={12} index={draft.m - 1} onIndexChange={setMonth} />
          <WheelColumn
            label="سنة"
            ariaLabel="السنة"
            count={yearCount}
            index={draft.y - years.from}
            disabledIndex={(i) => isDisabledDay(years.from + i, draft.m, clampDay(years.from + i, draft.m, day), min, max)}
            onIndexChange={setYear}
            renderValue={(i) => years.from + i}
          />
        </div>
        <p className="text-center text-sm text-muted-foreground tabular-nums">{toIsoDate({ y: draft.y, m: draft.m, d: day })}</p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button type="button" onClick={commit}>
            حفظ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
