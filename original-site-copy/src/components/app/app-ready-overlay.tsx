import { useEffect, useState } from "react";

import { subscribeToAppReady } from "@/lib/app-ready";

export function AppReadyOverlay() {
  const [visible, setVisible] = useState(true);

  useEffect(() => subscribeToAppReady(() => setVisible(false)), []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="جارٍ تشغيل Net Lite"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 14,
        background: "var(--background, #fff)",
        color: "var(--foreground, #171717)",
      }}
    >
      <div style={{ width: 38, height: 38, border: "3px solid currentColor", borderTopColor: "transparent", borderRadius: "50%" }} />
      <strong style={{ fontSize: 18 }}>Net Lite – نت لايت</strong>
      <span style={{ fontSize: 13, opacity: 0.7 }}>جارٍ تجهيز حسابك بأمان...</span>
    </div>
  );
}
