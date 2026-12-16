import { useMemo, useSyncExternalStore } from "react";

// One shared browser clock: live deadlines without background database polling.
let instant = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    instant = Date.now();
    timer = setInterval(() => {
      instant = Date.now();
      listeners.forEach((notify) => notify());
    }, 15_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

export function useClock() {
  const time = useSyncExternalStore(subscribe, () => instant, () => 0);
  return useMemo(() => new Date(time), [time]);
}