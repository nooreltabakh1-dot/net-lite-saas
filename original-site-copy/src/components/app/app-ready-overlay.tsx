import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentTenantId } from "@/lib/tenant-context";

const INTRO_STYLE = `
  .nl-startup-overlay,
  .nl-we-startup-overlay,
  .nl-intro-pending {
    position: fixed;
    inset: 0;
    z-index: 99999;
    display: grid;
    place-items: center;
    overflow: hidden;
    isolation: isolate;
  }

  .nl-startup-overlay.nl-intro-pending {
    background: #fff1f1;
  }

  .nl-startup-overlay {
    background:
      radial-gradient(ellipse 70% 26% at 50% 6%, rgb(255 255 255 / 10%), transparent 70%),
      linear-gradient(180deg, #E51E0C 0%, #8D0E02 100%);
  }

  .nl-we-startup-overlay {
    background:
      radial-gradient(ellipse 70% 26% at 50% 6%, rgb(255 255 255 / 10%), transparent 70%),
      linear-gradient(180deg, #6A3FA6 0%, #421F55 100%);
  }

  .nl-intro-stage {
    position: relative;
    width: min(100vw, 56.25dvh);
    height: min(100dvh, 177.78vw);
    overflow: hidden;
    container-type: size;
  }

  .nl-intro-monogram {
    position: absolute;
    top: 28.2%;
    left: 50%;
    display: block;
    width: 41.7%;
    height: auto;
    overflow: visible;
    opacity: 0;
    transform: translate(-50%, 60px) scale(.9);
    transform-origin: center center;
    animation: nl-intro-mark-rise 850ms cubic-bezier(.2,.7,.25,1) 750ms forwards;
  }

  @keyframes nl-intro-mark-rise {
    from { opacity: 0; transform: translate(-50%, 60px) scale(.9); }
    to { opacity: 1; transform: translate(-50%, 0) scale(1); }
  }

  .nl-intro-wordmark {
    position: absolute;
    top: 61%;
    left: 50%;
    margin: 0;
    color: #fff;
    direction: ltr;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 9.4cqh;
    font-weight: 700;
    letter-spacing: -.03em;
    line-height: 1;
    white-space: nowrap;
    opacity: 0;
    clip-path: inset(0 100% 0 0);
    transform: translateX(-50%);
    animation: nl-intro-caption-wipe 250ms ease-out 550ms forwards;
  }

  @keyframes nl-intro-caption-wipe {
    from { opacity: 0; clip-path: inset(0 100% 0 0); }
    to { opacity: 1; clip-path: inset(0 0 0 0); }
  }

  .nl-intro-decoration {
    position: absolute;
    top: 76%;
    left: 0;
    width: 100%;
    height: 11%;
    overflow: visible;
    opacity: 0;
    pointer-events: none;
    animation: nl-intro-decoration-appear 800ms ease-out 1s forwards;
  }

  @keyframes nl-intro-decoration-appear {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  .nl-intro-decoration path {
    fill: none;
    stroke: rgb(255 255 255 / 8%);
    stroke-width: 1;
    stroke-linecap: round;
  }

  .nl-intro-decoration circle {
    fill: rgb(255 255 255 / 6%);
  }

  @media (prefers-reduced-motion: reduce) {
    .nl-intro-monogram,
    .nl-intro-wordmark,
    .nl-intro-decoration {
      animation-duration: 1ms;
      animation-delay: 0ms;
    }
  }
`;

function IntroArtwork() {
  return (
    <>
      <div className="nl-intro-stage">
        <svg
          className="nl-intro-monogram"
          viewBox="0 0 300 350"
          role="presentation"
          aria-hidden="true"
        >
          <rect x="0" y="0" width="104" height="350" rx="52" fill="#fff" />
          <rect x="224" y="0" width="76" height="350" rx="38" fill="#fff" />
          <path d="M76 59.5H151L248 290.5H173Z" fill="#fff" />
        </svg>

        <div className="nl-intro-wordmark" aria-label="Net Lite">Net Lite</div>

        <svg className="nl-intro-decoration" viewBox="0 0 420 100" preserveAspectRatio="none" aria-hidden="true">
          <path d="M-8 30 C70 8 116 48 190 29 S310 10 428 32" />
          <path d="M-8 78 C76 58 132 91 218 73 S342 58 428 80" />
          <circle cx="54" cy="56" r="1.2" />
          <circle cx="116" cy="19" r="1" />
          <circle cx="178" cy="88" r="1.1" />
          <circle cx="264" cy="42" r="1" />
          <circle cx="338" cy="17" r="1.2" />
          <circle cx="382" cy="68" r="1" />
        </svg>
      </div>
    </>
  );
}

function EtisalatIntro() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setVisible(false), 4200);
    return () => window.clearTimeout(timeoutId);
  }, []);

  if (!visible) return null;

  return (
    <div className="nl-startup-overlay" aria-label="Net Lite" role="img">
      <style>{INTRO_STYLE}</style>
      <IntroArtwork />
    </div>
  );
}

/**
 * Select the startup animation from the merchant's persisted active workspace.
 * The current_tenant_id RPC is the source of truth; owners and signed-out
 * visitors retain the existing Etisalat intro.
 */
export function AppReadyOverlay() {
  const [section, setSection] = useState<"we" | "etisalat" | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function resolveActiveSection() {
      try {
        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError || !authData.user) {
          if (!cancelled) setSection("etisalat");
          return;
        }

        const tenantId = await resolveCurrentTenantId();
        if (!tenantId) {
          if (!cancelled) setSection("etisalat");
          return;
        }

        const { data: tenant, error } = await (supabase as any)
          .from("tenants")
          .select("slug")
          .eq("id", tenantId)
          .maybeSingle();
        if (error) throw error;

        if (!cancelled) {
          setSection(String(tenant?.slug ?? "").startsWith("we-") ? "we" : "etisalat");
        }
      } catch {
        if (!cancelled) setSection("etisalat");
      }
    }

    void resolveActiveSection();
    return () => { cancelled = true; };
  }, []);

  if (section === null) {
    return (
      <div className="nl-startup-overlay nl-intro-pending" aria-label="Net Lite" role="img">
        <style>{INTRO_STYLE}</style>
      </div>
    );
  }

  return section === "we" ? <WePurpleIntro /> : <EtisalatIntro />;
}

function WePurpleIntro() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setVisible(false), 4200);
    return () => window.clearTimeout(timeoutId);
  }, []);

  if (!visible) return null;

  return (
    <div className="nl-startup-overlay nl-we-startup-overlay" aria-label="Net Lite WE" role="img">
      <style>{INTRO_STYLE}</style>
      <IntroArtwork />
    </div>
  );
}
