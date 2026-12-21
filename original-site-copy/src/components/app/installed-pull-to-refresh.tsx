import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

const REFRESH_THRESHOLD = 64;
const MAX_PULL = 112;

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
  const [visible, setVisible] = useState(false);
  const [mounted, setMounted] = useState(false);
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
      setMounted(false);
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
      if (distance >= REFRESH_THRESHOLD) {
        if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
        setMounted(true);
        setVisible(true);
      }
      setPullSize(distance);
    };

    const hideAfterRelease = () => {
      pullSizeRef.current = 0;
      setPullSize(0);
      setVisible(false);
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => setMounted(false), 150);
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
      setMounted(true);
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
            try {
              const registration = await navigator.serviceWorker.getRegistration();
              if (registration) {
                await registration.update();
                const worker = registration.installing ?? registration.waiting;
                if (worker) {
                  if (worker.state !== "activated") {
                    await new Promise<void>((resolve) => {
                      let timeout: number | undefined;
                      const finish = () => {
                        worker.removeEventListener("statechange", onStateChange);
                        if (timeout !== undefined) window.clearTimeout(timeout);
                        resolve();
                      };
                      const onStateChange = () => {
                        if (worker.state === "activated" || worker.state === "redundant") {
                          finish();
                        }
                      };
                      worker.addEventListener("statechange", onStateChange);
                      timeout = window.setTimeout(finish, 3000);
                      onStateChange();
                    });
                  }
                  window.location.reload();
                }
              }
            } catch (error) {
              console.warn("Net Lite service worker update check failed", error);
            }
          }
          busy.current = false;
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
  if (!mounted) return null;
  return (
    <>
      <style>{`@keyframes nl-pull-refresh-badge-pulse { 0%, 100% { opacity: 0.6; } 50% { opacity: 1; } }`}</style>
      <svg
        aria-hidden="true"
        className="nl-installed-pull-indicator"
        width="36"
        height="36"
        viewBox="0 0 36 36"
        style={{
          display: "inline-block",
          background: "transparent",
          border: 0,
          boxShadow: "none",
          opacity: visible ? 1 : 0,
          transition: "opacity 150ms ease-out",
          animation: visible ? "nl-pull-refresh-badge-pulse 1.1s ease-in-out infinite" : "none",
        }}
      >
        <defs>
          <linearGradient id="nl-pull-refresh-badge-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ff1e3c" />
            <stop offset="40%" stopColor="#c8406f" />
            <stop offset="65%" stopColor="#995385" />
            <stop offset="100%" stopColor="#5572aa" />
          </linearGradient>
          <filter id="nl-pull-refresh-badge-glow" x="-100%" y="-100%" width="300%" height="300%">
            <feMorphology in="SourceAlpha" operator="dilate" radius="4" result="spread" />
            <feGaussianBlur in="spread" stdDeviation="6" result="blur" />
            <feFlood floodColor="#e8a33d" floodOpacity="0.55" result="amber" />
            <feComposite in="amber" in2="blur" operator="in" result="glow" />
            <feMerge>
              <feMergeNode in="glow" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <circle
          cx="18"
          cy="18"
          r="18"
          fill="url(#nl-pull-refresh-badge-gradient)"
          filter="url(#nl-pull-refresh-badge-glow)"
        />
        <text
          x="18"
          y="18"
          fill="#ffffff"
          fontSize="22"
          fontWeight="800"
          textAnchor="middle"
          dominantBaseline="central"
        >N</text>
      </svg>
    </>
  );
}
