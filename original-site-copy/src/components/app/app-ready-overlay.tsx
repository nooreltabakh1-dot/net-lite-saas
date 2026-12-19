import { useEffect, useState } from "react";

export function AppReadyOverlay() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    // The animated logo itself is the complete startup screen.
    // Reveal the app as soon as the logo entrance finishes; do not wait
    // for a second loading state or readiness overlay.
    const timeoutId = window.setTimeout(() => setVisible(false), 980);
    return () => window.clearTimeout(timeoutId);
  }, []);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="nl-startup-overlay"
    >
      <style>{`
        @keyframes nl-startup-n-enter {
          0% { opacity: 0; transform: translate3d(-112px, 0, 0) scale(.92); }
          72% { opacity: 1; transform: translate3d(7px, 0, 0) scale(1); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
        }

        @keyframes nl-startup-l-enter {
          0% { opacity: 0; transform: translate3d(112px, 0, 0) scale(.92); }
          72% { opacity: 1; transform: translate3d(-7px, 0, 0) scale(1); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
        }

        @keyframes nl-startup-line-enter {
          0% { opacity: 0; transform: translate3d(0, 38px, 0) scaleX(.18); }
          70% { opacity: 1; transform: translate3d(0, -3px, 0) scaleX(1.04); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) scaleX(1); }
        }

        .nl-startup-overlay {
          position: fixed;
          inset: 0;
          z-index: 9999;
          display: flex;
          align-items: center;
          justify-content: center;
          background: var(--background, #fff);
        }

        .nl-startup-logo {
          display: block;
          width: min(34vw, 148px);
          min-width: 112px;
          height: auto;
          overflow: visible;
        }

        .nl-startup-n {
          opacity: 0;
          transform-box: fill-box;
          transform-origin: center;
          animation: nl-startup-n-enter 780ms cubic-bezier(.2,.78,.22,1) 80ms forwards;
        }

        .nl-startup-l {
          opacity: 0;
          transform-box: fill-box;
          transform-origin: center;
          animation: nl-startup-l-enter 780ms cubic-bezier(.2,.78,.22,1) 80ms forwards;
        }

        .nl-startup-line {
          opacity: 0;
          transform-box: fill-box;
          transform-origin: center;
          animation: nl-startup-line-enter 620ms cubic-bezier(.2,.78,.22,1) 300ms forwards;
        }

        @media (prefers-reduced-motion: reduce) {
          .nl-startup-n, .nl-startup-l, .nl-startup-line {
            opacity: 1;
            transform: none;
            animation: none;
          }
        }
      `}</style>

      <svg
        className="nl-startup-logo"
        viewBox="0 0 1024 1024"
        role="img"
        aria-label="Net Lite"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect width="1024" height="1024" fill="#000" />
        <path
          className="nl-startup-n"
          d="M220 330h90v320h-90z M292 330h98l200 320h-98z M572 330h90v320h-90z"
          fill="#fff"
        />
        <path
          className="nl-startup-l"
          d="M720 330h90v235h110v85H720z"
          fill="#fff"
        />
        <rect
          className="nl-startup-line"
          x="330"
          y="755"
          width="364"
          height="57"
          rx="28.5"
          fill="#00e65c"
        />
      </svg>
    </div>
  );
}
