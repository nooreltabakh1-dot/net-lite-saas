import { useEffect, useRef, useState } from "react";

const REFRESH_THRESHOLD = 64;
const MAX_PULL = 112;
const RELOAD_BADGE_MINIMUM_MS = 450;
const SERVICE_WORKER_UPDATE_TIMEOUT_MS = 1_500;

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
  const [pullSize, setPullSize] = useState(0);
  const [installed] = useState(() => typeof window !== "undefined" && window.matchMedia("(display-mode: standalone)").matches);
  const [visible, setVisible] = useState(false);
  const [mounted, setMounted] = useState(false);
  const startY = useRef<number | null>(null);
  const eligible = useRef(false);
  const busy = useRef(false);
  const hideTimer = useRef<number | null>(null);
  const pullSizeRef = useRef(pullSize);

  useEffect(() => { pullSizeRef.current = pullSize; }, [pullSize]);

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
      const badgeShownAt = Date.now();
      setMounted(true);
      setVisible(true);

      void (async () => {
        const updateCheck = (async () => {
          try {
            const registration = await navigator.serviceWorker?.getRegistration();
            if (registration) await registration.update();
          } catch {
            // A failed update check must not prevent the pull-to-refresh reload.
          }
        })();

        let updateTimeout: number | undefined;
        await Promise.race([
          updateCheck,
          new Promise<void>((resolve) => {
            updateTimeout = window.setTimeout(resolve, SERVICE_WORKER_UPDATE_TIMEOUT_MS);
          }),
        ]);
        if (updateTimeout !== undefined) window.clearTimeout(updateTimeout);

        const remainingBadgeTime = Math.max(
          0,
          RELOAD_BADGE_MINIMUM_MS - (Date.now() - badgeShownAt),
        );
        window.setTimeout(() => window.location.reload(), remainingBadgeTime);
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
  }, [installed]);

  if (!installed || !mounted) return null;
  return (
    <>
      <style>{`
        @keyframes nl-pull-refresh-badge-pulse {
          0%, 100% { opacity: 0.6; }
          50% { opacity: 1; }
        }
        .nl-pull-refresh-badge-stage {
          position: fixed;
          top: max(0px, env(safe-area-inset-top));
          left: 50%;
          z-index: 10000;
          display: grid;
          width: 120px;
          height: 120px;
          place-items: center;
          overflow: visible;
          pointer-events: none;
          transform: translateX(-50%);
          opacity: ${visible ? 1 : 0};
          transition: opacity 150ms ease-out;
        }
        .nl-pull-refresh-badge {
          display: grid;
          width: 27px;
          height: 27px;
          place-items: center;
          overflow: visible;
          border: 0;
          border-radius: 50%;
          background: linear-gradient(135deg, #ff1e3c 0%, #c8406f 40%, #995385 65%, #5572aa 100%);
          box-shadow:
            0 0 14px 4px rgba(240, 166, 58, 0.50),
            0 0 30px 12px rgba(240, 166, 58, 0.22);
          color: #fff;
          font-size: 16px;
          font-weight: 800;
          line-height: 1;
          text-align: center;
          animation: ${visible ? "nl-pull-refresh-badge-pulse 1.1s ease-in-out infinite" : "none"};
        }
      `}</style>
      <div aria-hidden="true" className="nl-pull-refresh-badge-stage">
        <div className="nl-pull-refresh-badge">N</div>
      </div>
    </>
  );
}
