// A deploy replaces the hashed asset set. A page that loaded its HTML just
// before the switch can ask for chunks that no longer exist, and the app then
// renders nothing at all. Reload once to pick up the new build instead of
// leaving the user on a blank screen.
//
// Two hard limits: never reload more than once a minute (so a genuinely broken
// build cannot turn into a reload loop), and never reload while the user has
// typed into a form, because that would throw their work away.

const RELOAD_KEY = "net-lite:chunk-reload-at";
const RELOAD_WINDOW_MS = 60_000;
const CHUNK_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i;

let typedInForm = false;

function hasTypedInForm(): boolean {
  return typedInForm;
}

function reloadOnce(): boolean {
  if (hasTypedInForm()) return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Number.isFinite(last) && Date.now() - last < RELOAD_WINDOW_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // No sessionStorage (private mode, blocked storage): still reload once, the
    // in-memory flag below keeps it from looping.
    if (reloadedThisDocument) return false;
    reloadedThisDocument = true;
  }
  window.location.reload();
  return true;
}

let reloadedThisDocument = false;

/** Installs the guard once per document. Safe to call on the server. */
export function installChunkReloadGuard(): void {
  if (typeof window === "undefined") return;
  if ((window as unknown as { __nlChunkGuard?: boolean }).__nlChunkGuard) return;
  (window as unknown as { __nlChunkGuard?: boolean }).__nlChunkGuard = true;

  window.addEventListener(
    "input",
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("form")) typedInForm = true;
    },
    true,
  );

  // Vite fires this when a dynamic import fails to load.
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    reloadOnce();
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason as { message?: string } | string | undefined;
    const message = typeof reason === "string" ? reason : reason?.message ?? "";
    if (CHUNK_ERROR.test(message)) reloadOnce();
  });
}
