import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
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
      radial-gradient(ellipse 53.6% 100% at 50% 22.5%, rgb(255 35 14 / 86%), rgb(255 35 14 / 0) 88%),
      linear-gradient(180deg, #BD1707 0%, #7A0A02 100%);
  }

  .nl-we-startup-overlay {
    background:
      radial-gradient(ellipse 68.2% 80.5% at 50% 33.4%, rgb(146 98 255 / 38%), rgb(146 98 255 / 0) 81%),
      linear-gradient(180deg, #5C3590 0%, #401D4E 100%);
  }

  .nl-intro-stage {
    position: relative;
    width: min(100vw, 56.25dvh);
    height: min(100dvh, 177.78vw);
    overflow: hidden;
    container-type: size;
  }

  .nl-intro-monogram { position: absolute; top: 28.28%; left: 49.64%; display: block; width: 41.944%; height: auto; overflow: visible; transform: translateX(-50%); }
  .nl-intro-part { transform-box: view-box; transform-origin: 50% 100%; transform: scaleY(0); animation-name: nl-intro-grow; animation-fill-mode: forwards; animation-timing-function: cubic-bezier(.25,.8,.3,1); }
  .nl-intro-left { animation-duration: .46s; animation-delay: .58s; }
  .nl-intro-right { animation-duration: .34s; animation-delay: .70s; }
  .nl-intro-diag { animation-duration: .14s; animation-delay: .90s; }
  @keyframes nl-intro-grow { from { transform: scaleY(0); } to { transform: scaleY(1); } }
  .nl-intro-lift { animation: nl-intro-lift .44s cubic-bezier(.45,.05,.55,.95) 1.04s both; }
  @keyframes nl-intro-lift { from { transform: translateY(106px); } to { transform: translateY(0); } }

  /* Known font difference, not a regression: the launch wordmark is more condensed than the reference video.
   * Cap height matches after scaleY(1.135), but both t ascenders are about 4px shorter than the reference. */
  .nl-intro-wordmark {
    position: absolute;
    top: 60%;
    left: 49.93%;
    margin: 0;
    color: #fff;
    direction: ltr;
    font-family: Arial, Helvetica, sans-serif;
    font-size: 8.36cqh;
    font-weight: 700;
    letter-spacing: .01em;
    word-spacing: -.065em;
    line-height: 1;
    white-space: nowrap;
    opacity: 1;
    clip-path: inset(0 100% 0 0);
    transform: translateX(-50%) scaleY(1.135);
    transform-origin: top center;
    animation: nl-intro-caption-wipe .32s linear 1.24s forwards;
  }

  @keyframes nl-intro-caption-wipe {
    from { clip-path: inset(0 100% 0 0); }
    to { clip-path: inset(0 0 0 0); }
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
    animation: nl-intro-decoration-appear .09s ease-out 1.36s forwards;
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
    .nl-intro-part,
    .nl-intro-lift,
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
          viewBox="0 0 302 351"
          role="presentation"
          aria-hidden="true"
        >
          <g className="nl-intro-lift">
            <path className="nl-intro-part nl-intro-left" d="M0 51.5 A51.5 51.5 0 0 1 103 51.5 L103 299.5 A51.5 51.5 0 0 1 0 299.5 Z" fill="#fff" />
            <path className="nl-intro-part nl-intro-right" d="M222 40 A40 40 0 0 1 302 40 L302 311 A40 40 0 0 1 222 311 Z" fill="#fff" />
            <path className="nl-intro-part nl-intro-diag" d="M102 78.8 L222 201.1 L222 273.2 L102 169.9 Z" fill="#fff" />
          </g>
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
  // The public price list is a page a customer opens from a link: it must land on
  // the packages, with no app intro in front of it.
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  useEffect(() => {
    let cancelled = false;
    let deadlineReached = false;

    let timeoutId: number;
    const deadline = new Promise<void>((resolve) => {
      timeoutId = window.setTimeout(() => {
        deadlineReached = true;
        if (!cancelled) setSection("etisalat");
        resolve();
      }, 1200);
    });

    async function resolveActiveSection() {
      try {
        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError || !authData.user) {
          if (!cancelled && !deadlineReached) setSection("etisalat");
          return;
        }

        const tenantId = await resolveCurrentTenantId();
        if (!tenantId) {
          if (!cancelled && !deadlineReached) setSection("etisalat");
          return;
        }

        const { data: tenant, error } = await (supabase as any)
          .from("tenants")
          .select("slug")
          .eq("id", tenantId)
          .maybeSingle();
        if (error) throw error;

        if (!cancelled && !deadlineReached) {
          setSection(String(tenant?.slug ?? "").startsWith("we-") ? "we" : "etisalat");
        }
      } catch {
        if (!cancelled && !deadlineReached) setSection("etisalat");
      }
    }

    void Promise.race([resolveActiveSection(), deadline]).then(() => {
      window.clearTimeout(timeoutId);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, []);

  if (pathname.startsWith("/list/")) return null;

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
