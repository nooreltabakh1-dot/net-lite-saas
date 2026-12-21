import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { resolveCurrentTenantId } from "@/lib/tenant-context";

const WORDMARK = ["N", "e", "t", " ", "L", "i", "t", "e"];

function EtisalatIntro() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    // Play the brand intro once per full app load, not during client-side navigation.
    const timeoutId = window.setTimeout(() => setVisible(false), 4000);
    return () => window.clearTimeout(timeoutId);
  }, []);

  if (!visible) return null;

  return (
    <div className="nl-startup-overlay" aria-label="Net Lite" role="img">
      <style>{`
        @keyframes nl-intro-background {
          0%, 19% { background-color: #fff1f1; }
          23%, 100% { background-color: #E30613; }
        }

        @keyframes nl-intro-icon {
          0% { opacity: 0; transform: scale(.72); }
          8% { opacity: 1; transform: scale(1); }
          17% { opacity: 1; transform: scale(1.13); }
          22%, 100% { opacity: 0; transform: scale(1.2); }
        }

        @keyframes nl-intro-red-field {
          0%, 19% { opacity: 0; }
          24%, 100% { opacity: 1; }
        }

        @keyframes nl-intro-sweep {
          0%, 28% { transform: translateX(125%); opacity: 0; }
          34% { opacity: .5; }
          54%, 100% { transform: translateX(-125%); opacity: 0; }
        }

        @keyframes nl-intro-stem {
          0%, 31% { opacity: 0; transform: translateY(76px); }
          43% { opacity: 1; transform: translateY(-5px); }
          49%, 100% { opacity: 1; transform: translateY(0); }
        }

        @keyframes nl-intro-diagonal {
          0%, 39% { opacity: 0; clip-path: inset(100% 0 0); }
          52% { opacity: 1; clip-path: inset(0 0 0); }
          58%, 100% { opacity: 1; clip-path: inset(0 0 0); }
        }

        @keyframes nl-intro-lockup {
          0%, 49% { opacity: 0; transform: translateY(22px) scale(.94); }
          61%, 100% { opacity: 1; transform: translateY(0) scale(1); }
        }

        @keyframes nl-intro-letter {
          0%, 54% { opacity: 0; transform: translateY(13px); }
          72%, 100% { opacity: 1; transform: translateY(0); }
        }

        @keyframes nl-intro-wave {
          0%, 73% { stroke-dashoffset: 520; opacity: 0; }
          79% { opacity: .9; }
          91%, 100% { stroke-dashoffset: 0; opacity: .9; }
        }

        @keyframes nl-intro-dots {
          0%, 80% { opacity: 0; transform: translateY(8px); }
          94%, 100% { opacity: .42; transform: translateY(0); }
        }

        .nl-startup-overlay {
          position: fixed;
          inset: 0;
          z-index: 99999;
          display: grid;
          place-items: center;
          overflow: hidden;
          background: #fff1f1;
          animation: nl-intro-background 4s linear forwards;
          isolation: isolate;
        }

        .nl-intro-red-field {
          position: absolute;
          inset: 0;
          z-index: -1;
          opacity: 0;
          background:
            radial-gradient(ellipse 78% 62% at 50% 4%, #ff4a50 0%, #f21a25 38%, #E30613 68%, #9d0010 100%);
          animation: nl-intro-red-field 4s ease-out forwards;
        }

        .nl-intro-icon-lockup {
          position: absolute;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
          animation: nl-intro-icon 900ms cubic-bezier(.2,.8,.2,1) forwards;
        }

        .nl-intro-app-icon {
          display: grid;
          width: 62px;
          height: 62px;
          place-items: center;
          border-radius: 17px;
          background: #E30613;
          box-shadow: 0 8px 24px rgb(0 0 0 / 9%);
        }

        .nl-intro-app-icon svg { width: 40px; height: 40px; }

        .nl-intro-mini-wordmark {
          color: #242424;
          font: 600 12px/1 Arial, Helvetica, sans-serif;
          letter-spacing: -.035em;
        }

        .nl-intro-light-sweep {
          position: absolute;
          inset: -20% auto -20% -35%;
          width: 28%;
          z-index: 0;
          pointer-events: none;
          background: linear-gradient(90deg, transparent, rgb(255 255 255 / 19%), transparent);
          transform: translateX(125%) skewX(-18deg);
          animation: nl-intro-sweep 4s ease-in-out forwards;
        }

        .nl-intro-main-lockup {
          position: relative;
          z-index: 1;
          display: flex;
          width: min(72vw, 390px);
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 14px;
          opacity: 0;
          animation: nl-intro-lockup 4s cubic-bezier(.2,.75,.2,1) forwards;
        }

        .nl-intro-monogram {
          display: block;
          width: clamp(116px, 32vw, 174px);
          height: auto;
          overflow: visible;
        }

        .nl-intro-stem {
          opacity: 0;
          animation: nl-intro-stem 4s cubic-bezier(.2,.8,.2,1) forwards;
        }

        .nl-intro-stem-right { animation-delay: 90ms; }

        .nl-intro-diagonal {
          opacity: 0;
          animation: nl-intro-diagonal 4s cubic-bezier(.2,.8,.2,1) forwards;
        }

        .nl-intro-wordmark {
          display: flex;
          min-height: 42px;
          align-items: center;
          justify-content: center;
          direction: ltr;
          color: #fff;
          font-family: Arial, Helvetica, sans-serif;
          font-size: clamp(31px, 8vw, 43px);
          font-stretch: condensed;
          font-weight: 600;
          letter-spacing: -.055em;
          line-height: 1;
          white-space: pre;
        }

        .nl-intro-letter {
          display: inline-block;
          opacity: 0;
          animation: nl-intro-letter 4s cubic-bezier(.2,.8,.2,1) forwards;
        }

        .nl-intro-wave {
          position: absolute;
          right: 0;
          bottom: 20%;
          left: 0;
          width: 100%;
          height: 58px;
          overflow: visible;
        }

        .nl-intro-wave path {
          fill: none;
          stroke: rgb(255 255 255 / 86%);
          stroke-width: 1.5;
          stroke-linecap: round;
          stroke-dasharray: 520;
          stroke-dashoffset: 520;
          opacity: 0;
          animation: nl-intro-wave 4s ease-out forwards;
        }

        .nl-intro-dots {
          position: absolute;
          right: 0;
          bottom: 8%;
          left: 0;
          height: 44px;
          opacity: 0;
          background-image: radial-gradient(circle, rgb(255 255 255 / 76%) 1px, transparent 1.5px);
          background-size: 17px 17px;
          mask-image: linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent);
          animation: nl-intro-dots 4s ease-out forwards;
        }

        @media (prefers-reduced-motion: reduce) {
          .nl-startup-overlay,
          .nl-intro-red-field,
          .nl-intro-icon-lockup,
          .nl-intro-light-sweep,
          .nl-intro-main-lockup,
          .nl-intro-stem,
          .nl-intro-diagonal,
          .nl-intro-letter,
          .nl-intro-wave path,
          .nl-intro-dots {
            animation-duration: 1ms;
          }
        }
      `}</style>

      <div className="nl-intro-red-field" />
      <div className="nl-intro-light-sweep" />

      <div className="nl-intro-icon-lockup">
        <div className="nl-intro-app-icon">
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <path d="M8 8h7l18 25V8h7v32h-7L15 15v25H8z" fill="#fff" />
          </svg>
        </div>
        <span className="nl-intro-mini-wordmark">Net Lite</span>
      </div>

      <div className="nl-intro-main-lockup">
        <svg className="nl-intro-monogram" viewBox="0 0 240 180" aria-hidden="true">
          <rect className="nl-intro-stem" x="30" y="22" width="42" height="136" rx="2" fill="#fff" />
          <rect className="nl-intro-stem nl-intro-stem-right" x="180" y="22" width="30" height="136" rx="2" fill="#fff" />
          <path className="nl-intro-diagonal" d="M65 22h42l105 136h-42z" fill="#fff" />
        </svg>

        <div className="nl-intro-wordmark" aria-label="Net Lite">
          {WORDMARK.map((letter, index) => (
            <span
              className="nl-intro-letter"
              key={index}
              style={{ animationDelay: `${index * 0.055}s` }}
            >
              {letter === " " ? "\u00a0" : letter}
            </span>
          ))}
        </div>
      </div>

      <svg className="nl-intro-wave" viewBox="0 0 420 58" preserveAspectRatio="none" aria-hidden="true">
        <path d="M-10 31 C55 4 95 55 160 29 S270 5 330 30 S390 48 430 20" />
      </svg>
      <div className="nl-intro-dots" />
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
          .select("slug, brand")
          .eq("id", tenantId)
          .maybeSingle();
        if (error) throw error;

        if (!cancelled) {
          const brand = tenant?.brand;
          const useWeIntro = brand === "we" ||
            (brand !== "etisalat" && String(tenant?.slug ?? "").startsWith("we-"));
          setSection(useWeIntro ? "we" : "etisalat");
        }
      } catch {
        if (!cancelled) setSection("etisalat");
      }
    }

    void resolveActiveSection();
    return () => { cancelled = true; };
  }, []);

  if (section === null) {
    return <div className="nl-startup-overlay" aria-label="Net Lite" role="img" />;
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
      <style>{`
        @keyframes nl-we-gradient-breathe {
          0%, 100% { background-position: 50% 0%; }
          50% { background-position: 50% 100%; }
        }

        @keyframes nl-we-mark-appear {
          0% { opacity: 0; transform: scale(.92); }
          100% { opacity: 1; transform: scale(1); }
        }

        @keyframes nl-we-wordmark-reveal {
          0% { opacity: 0; clip-path: inset(0 100% 0 0); letter-spacing: .22em; }
          100% { opacity: 1; clip-path: inset(0 0 0 0); letter-spacing: -.045em; }
        }

        @keyframes nl-we-wave-rise {
          0% { stroke-dashoffset: 560; opacity: 0; transform: translateY(22px); }
          22% { opacity: .78; }
          100% { stroke-dashoffset: 0; opacity: .78; transform: translateY(0); }
        }

        @keyframes nl-we-particles-drift {
          0% { opacity: 0; transform: translateY(14px); }
          25% { opacity: .34; }
          100% { opacity: .34; transform: translateY(-8px); }
        }

        .nl-we-startup-overlay {
          position: fixed;
          inset: 0;
          z-index: 99999;
          display: grid;
          place-items: center;
          width: 100%;
          min-height: 100vh;
          min-height: 100dvh;
          overflow: hidden;
          isolation: isolate;
          background-color: #5B2C91;
          background-image: radial-gradient(ellipse 78% 58% at 50% 12%, #7043a5 0%, #5B2C91 58%, #35145f 100%);
          background-size: 100% 150%;
          animation: nl-we-gradient-breathe 4.2s ease-in-out forwards;
        }

        .nl-we-intro-stage {
          position: relative;
          width: min(100vw, 56.25dvh);
          height: min(100dvh, 177.78vw);
          overflow: hidden;
          display: grid;
          place-items: center;
        }

        .nl-we-lockup {
          position: absolute;
          top: 44%;
          left: 50%;
          display: flex;
          width: 82%;
          flex-direction: column;
          align-items: center;
          gap: 22px;
          transform: translate(-50%, -50%);
        }

        .nl-we-mark {
          width: clamp(132px, 36vw, 194px);
          height: auto;
          opacity: 0;
          animation: nl-we-mark-appear 600ms ease-out .0s forwards;
        }

        .nl-we-wordmark {
          overflow: hidden;
          color: #fff;
          font: 600 clamp(36px, 9vw, 48px)/1 Arial, Helvetica, sans-serif;
          white-space: nowrap;
          direction: ltr;
          opacity: 0;
          animation: nl-we-wordmark-reveal 1s cubic-bezier(.2,.75,.25,1) .6s forwards;
        }

        .nl-we-wave {
          position: absolute;
          right: -2%;
          bottom: 17%;
          left: -2%;
          width: 104%;
          height: 68px;
          overflow: visible;
        }

        .nl-we-wave path {
          fill: none;
          stroke: rgb(255 255 255 / 72%);
          stroke-width: 1.25;
          stroke-linecap: round;
          stroke-dasharray: 560;
          stroke-dashoffset: 560;
          opacity: 0;
          transform: translateY(22px);
          animation: nl-we-wave-rise 3.3s cubic-bezier(.2,.65,.3,1) .9s forwards;
        }

        .nl-we-particles {
          position: absolute;
          right: 0;
          bottom: 7%;
          left: 0;
          height: 66px;
          background-image:
            radial-gradient(circle, rgb(255 255 255 / 72%) 1px, transparent 1.6px),
            radial-gradient(circle, rgb(255 255 255 / 52%) .8px, transparent 1.4px);
          background-size: 29px 25px, 43px 31px;
          background-position: 4px 3px, 18px 13px;
          mask-image: linear-gradient(90deg, transparent, #000 16%, #000 84%, transparent);
          opacity: 0;
          animation: nl-we-particles-drift 3.3s ease-out .9s forwards;
        }

        @media (prefers-reduced-motion: reduce) {
          .nl-we-startup-overlay,
          .nl-we-mark,
          .nl-we-wordmark,
          .nl-we-wave path,
          .nl-we-particles {
            animation-duration: 1ms;
            animation-delay: 0ms;
          }
        }
      `}</style>

      <div className="nl-we-intro-stage">
        <div className="nl-we-lockup">
          <svg className="nl-we-mark" viewBox="0 0 240 180" aria-hidden="true">
            <path d="M28 20h44l138 140h-44z" fill="#fff" />
            <path d="M28 20h44v140H28z" fill="#fff" />
            <path d="M168 20h42v140h-42z" fill="#fff" />
          </svg>
          <div className="nl-we-wordmark">Net Lite</div>
        </div>

        <svg className="nl-we-wave" viewBox="0 0 560 68" preserveAspectRatio="none" aria-hidden="true">
          <path d="M-12 38 C70 8 126 64 212 35 S354 8 424 37 S510 54 572 24" />
        </svg>
        <div className="nl-we-particles" />
      </div>
    </div>
  );
}
