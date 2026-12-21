import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

const REFRESH_THRESHOLD = 64;
const MAX_PULL = 112;
const MIN_INDICATOR = 20;
const MAX_INDICATOR = 48;

function isBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  return Boolean(target.closest(
    [
      "[role='dialog']",
      "[data-radix-dialog-content]",
      "[data-radix-alert-dialog-content]",
      "[data-radix-sheet-content]",
      "[data-vaul-drawer]",
      ".nl-assistant-composer",
      "[data-assistant-composer]",
    ].join(","),
  ));
}

function dialogIsOpen(): boolean {
  return Boolean(document.querySelector(
    "[role='dialog'], [data-radix-dialog-content][data-state='open'], [data-radix-alert-dialog-content][data-state='open'], [data-radix-sheet-content][data-state='open'], [data-vaul-drawer][data-vaul-drawer-visible]",
  ));
}

export function InstalledPullToRefresh() {
  const queryClient = useQueryClient();
  const [pullSize, setPullSize] = useState(0);
  const [installed] = useState(() => typeof window !== "undefined" && window.matchMedia("(display-mode: standalone)").matches);
  const [refreshing, setRefreshing] = useState(false);
  const [visible, setVisible] = useState(false);
  const startY = useRef<number | null>(null);
  const eligible = useRef(false);
  const busy = useRef(false);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!installed) return;

    const atTop = () => window.scrollY <= 0
      && document.documentElement.scrollTop <= 0
      && document.body.scrollTop <= 0;

    const resetIndicator = () => {
      pullSizeRef.current = 0;
      setPullSize(0);
      setVisible(false);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (busy.current || event.touches.length !== 1 || !atTop() || dialogIsOpen() || isBlockedTarget(event.target)) {
        startY.current = null;
        eligible.current = false;
        return;
      }
      startY.current = event.touches[0]?.clientY ?? null;
      eligible.current = startY.current !== null;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!eligible.current || startY.current === null || busy.current) return;
      if (!atTop() || dialogIsOpen() || isBlockedTarget(event.target)) {
        eligible.current = false;
        startY.current = null;
        resetIndicator();
        return;
      }
      const currentY = event.touches[0]?.clientY;
      if (currentY === undefined) return;
      const distance = Math.max(0, Math.min(MAX_PULL, currentY - startY.current));
      if (distance <= 0) {
        resetIndicator();
        return;
      }
      pullSizeRef.current = distance;
      setVisible(true);
      setPullSize(distance);
    };

    const hideAfterRelease = () => {
      pullSizeRef.current = 0;
      setPullSize(0);
      hideTimer.current = window.setTimeout(() => setVisible(false), 150);
    };

    const onTouchEnd = () => {
      if (!eligible.current) return;
      const shouldRefresh = pullSizeRef.current >= REFRESH_THRESHOLD && atTop() && !dialogIsOpen();
      eligible.current = false;
      startY.current = null;
      if (!shouldRefresh || busy.current) {
        hideAfterRelease();
        return;
      }

      busy.current = true;
      setRefreshing(true);
      setVisible(true);
      void (async () => {
        try {
          const activeQueries = queryClient.getQueryCache().getAll()
            .filter((query) => query.getObserversCount() > 0);
          await Promise.all(activeQueries.map((query) =>
            queryClient.invalidateQueries({
              queryKey: query.queryKey,
              exact: true,
              refetchType: "active",
            }),
          ));
        } finally {
          if ("serviceWorker" in navigator) {
            void navigator.serviceWorker.getRegistration()
              .then((registration) => registration?.update())
              .catch((error) => {
                console.warn("Net Lite service worker update check failed", error);
              });
          }
          busy.current = false;
          setRefreshing(false);
          hideAfterRelease();
        }
      })();
    };

    const onTouchCancel = () => {
      eligible.current = false;
      startY.current = null;
      if (!busy.current) hideAfterRelease();
    };

    document.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
    document.addEventListener("touchmove", onTouchMove, { passive: true, capture: true });
    document.addEventListener("touchend", onTouchEnd, { passive: true, capture: true });
    document.addEventListener("touchcancel", onTouchCancel, { passive: true, capture: true });
    return () => {
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchmove", onTouchMove, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", onTouchCancel, true);
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    };
  }, [installed, queryClient]);

  const pullSizeRef = useRef(pullSize);
  useEffect(() => { pullSizeRef.current = pullSize; }, [pullSize]);

  if (!installed) return null;
  const size = Math.round(MIN_INDICATOR + (Math.min(pullSize, MAX_PULL) / MAX_PULL) * (MAX_INDICATOR - MIN_INDICATOR));
  return (
    <div
      aria-hidden="true"
      className={`nl-installed-pull-indicator ${refreshing ? "is-refreshing" : ""}`}
      style={{ width: size, height: size, opacity: visible ? Math.min(1, 0.25 + pullSize / REFRESH_THRESHOLD) : 0 }}
    >
      <span />
    </div>
  );
}
