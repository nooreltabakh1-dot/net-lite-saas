import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/** Renders long lists in pages of 40 to keep the phone fast. */
export function useShowMore<T>(items: T[], resetKey: unknown, step = 40) {
  const [n, setN] = useState(step);
  useEffect(() => setN(step), [resetKey, step]);
  const visible = items.slice(0, n);
  const more =
    items.length > n ? (
      <Button variant="outline" className="mt-3 w-full" onClick={() => setN((x) => x + step)}>
        عرض المزيد ({items.length - n})
      </Button>
    ) : null;
  return { visible, more };
}
