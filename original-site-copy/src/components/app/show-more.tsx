import { useCallback, useEffect, useRef, useState } from "react";

/** Reveals the next local batch automatically when the list approaches the viewport. */
export function ScrollSentinel({
  onLoadMore,
  rearmKey,
  disabled = false,
}: {
  onLoadMore: () => void;
  rearmKey: unknown;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  const triggered = useRef(false);
  const previousKey = useRef(rearmKey);

  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    if (previousKey.current !== rearmKey) {
      triggered.current = false;
      previousKey.current = rearmKey;
    }
    if (disabled) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            triggered.current = false;
          } else if (!triggered.current) {
            triggered.current = true;
            onLoadMoreRef.current();
          }
        }
      },
      { rootMargin: "320px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [disabled, rearmKey]);

  return <div ref={ref} className="h-2 w-full" aria-hidden="true" />;
}

/**
 * Keeps the initial render lightweight and reveals more already-loaded records
 * during normal scrolling. The data query remains unchanged.
 */
export function useShowMore<T>(items: T[], resetKey: unknown, step = 40) {
  const [n, setN] = useState(step);
  useEffect(() => setN(step), [resetKey, step]);

  const loadMore = useCallback(() => {
    setN((current) => Math.min(items.length, current + step));
  }, [items.length, n, step]);

  const visible = items.slice(0, n);
  const more = items.length > n ? <ScrollSentinel onLoadMore={loadMore} rearmKey={n} /> : null;
  return { visible, more };
}

/** Accumulates server-fetched pages while keeping pagination out of the UI. */
export function useAccumulatedPages<T>(page: number, rows: T[] | undefined, keyField = "id") {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    if (!rows) return;
    setItems((current) => {
      if (page === 0) return rows;
      const known = new Set(current.map((item) => String((item as any)[keyField])));
      return [...current, ...rows.filter((item) => !known.has(String((item as any)[keyField])))];
    });
  }, [page, rows, keyField]);
  return page === 0 ? rows ?? [] : items;
}
