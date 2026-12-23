/**
 * Keeps the fixed bottom navigation out of the way while the on-screen
 * keyboard is open.
 *
 * The Android app hosts the dashboard in a WebView that resizes itself when
 * the keyboard opens (adjustResize). The resize shrinks the visible height, so
 * `position: fixed; bottom: 0` ends up sitting directly above the keyboard,
 * on top of the list. The mobile website keeps its layout viewport and only
 * shrinks the visual viewport, which is why the bar does not jump there.
 *
 * Detection: compare the currently visible height with the tallest height seen
 * for this orientation. A keyboard-sized shrink (>= KEYBOARD_MIN_SHRINK_PX)
 * flags <html> with `nl-keyboard-open`; the stylesheet then hides the bottom
 * bar until the height comes back. A browser toolbar showing or hiding changes
 * the height by well under the threshold, so ordinary scrolling never hides
 * the bar.
 */

/**
 * Smallest shrink we treat as a keyboard. Phone keyboards take 250px or more;
 * a mobile browser's URL bar showing or hiding takes about 60-110px.
 */
export const KEYBOARD_MIN_SHRINK_PX = 150;

/** Class toggled on <html> while the keyboard is open. */
export const KEYBOARD_OPEN_CLASS = "nl-keyboard-open";

export function isKeyboardSizedShrink(shrinkPx: number): boolean {
  return shrinkPx >= KEYBOARD_MIN_SHRINK_PX;
}

/** The height of the page the user can actually see right now, in CSS pixels. */
function visibleHeight(): number {
  if (typeof window === "undefined") return 0;
  const heights: number[] = [];
  if (window.innerHeight > 0) heights.push(window.innerHeight);
  if (document.documentElement.clientHeight > 0) heights.push(document.documentElement.clientHeight);
  const viewport = window.visualViewport;
  // Pinch zoom shrinks the visual viewport without a keyboard, so ignore it.
  if (viewport && viewport.scale <= 1.05 && viewport.height > 0) heights.push(viewport.height);
  return heights.length > 0 ? Math.min(...heights) : 0;
}

function attach(): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let baseline = visibleHeight();

  const measure = () => {
    const height = visibleHeight();
    if (height <= 0) return;
    // Only ever grow the reference height, so it tracks the room the page really
    // has instead of creeping down every time the keyboard opens.
    if (height > baseline) baseline = height;
    root.classList.toggle(KEYBOARD_OPEN_CLASS, isKeyboardSizedShrink(baseline - height));
  };

  const onOrientationChange = () => {
    // A rotation is a new screen height; measure it from scratch.
    baseline = 0;
    window.setTimeout(measure, 250);
  };

  measure();
  window.addEventListener("resize", measure, { passive: true });
  window.addEventListener("orientationchange", onOrientationChange);
  viewport?.addEventListener("resize", measure);
  viewport?.addEventListener("scroll", measure);

  return () => {
    window.removeEventListener("resize", measure);
    window.removeEventListener("orientationchange", onOrientationChange);
    viewport?.removeEventListener("resize", measure);
    viewport?.removeEventListener("scroll", measure);
  };
}

let consumers = 0;
let detach: (() => void) | null = null;

/**
 * Start watching the keyboard for as long as the calling shell is mounted.
 * Returns a cleanup function; safe to call from several shells at once.
 */
export function watchOnScreenKeyboard(): () => void {
  if (typeof window === "undefined") return () => {};
  consumers += 1;
  if (!detach) detach = attach();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    consumers -= 1;
    if (consumers === 0 && detach) {
      detach();
      detach = null;
      document.documentElement.classList.remove(KEYBOARD_OPEN_CLASS);
    }
  };
}
