import { useEffect, useState } from "react";

const WORDMARK = ["N", "e", "t", " ", "L", "i", "t", "e"];

export function AppReadyOverlay() {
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
          0%, 19% { background-color: #F9F9F9; }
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
          background: #F9F9F9;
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
              style={{ animationDelay: `${2.2 + index * 0.055}s` }}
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
