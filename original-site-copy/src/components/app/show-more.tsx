import { useCallback, useEffect, useRef, useState } from "react";

/** Reveals the next local batch automatically when the list approaches the viewport. */
function ScrollSentinel({ onLoadMore }: { onLoadMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMore();
      },
      { rootMargin: "320px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [onLoadMore]);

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
  }, [items.length, step]);

  const visible = items.slice(0, n);
  const more = items.length > n ? <ScrollSentinel onLoadMore={loadMore} /> : null;
  return { visible, more };
}
