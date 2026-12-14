const APP_READY_EVENT = "net-lite-app-ready";
const APP_READY_ATTRIBUTE = "netLiteAppReady";

/**
 * Signals that the client app has finished its startup checks.
 * The persistent marker makes this safe even if the root listener mounts later.
 */
export function markAppReady() {
  if (typeof document !== "undefined") {
    document.documentElement.dataset[APP_READY_ATTRIBUTE] = "true";
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(APP_READY_EVENT));
  }
}

/**
 * Subscribes to readiness and immediately observes an earlier signal.
 * This closes the child-effect-before-parent-effect race during React mount.
 */
export function subscribeToAppReady(onReady: () => void) {
  let active = true;
  let notified = false;
  const notify = () => {
    if (!active || notified) return;
    notified = true;
    onReady();
  };

  window.addEventListener(APP_READY_EVENT, notify);
  if (document.documentElement.dataset[APP_READY_ATTRIBUTE] === "true") {
    notify();
  }

  return () => {
    active = false;
    window.removeEventListener(APP_READY_EVENT, notify);
  };
}
