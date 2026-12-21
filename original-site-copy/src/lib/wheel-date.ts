/** Pure helpers behind the wheel date picker. Kept separate so they can be unit tested. */

export type WheelDate = { y: number; m: number; d: number };

export const WHEEL_ITEM_HEIGHT = 40;
export const WHEEL_VISIBLE_ROWS = 5;

/** Padding above the first row and below the last one, so any row can sit in the middle. */
export function wheelPad(rows: number = WHEEL_VISIBLE_ROWS, itemHeight: number = WHEEL_ITEM_HEIGHT): number {
  return ((Math.max(1, rows) - 1) / 2) * itemHeight;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function parseIsoDate(value?: string | null): WheelDate | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12) return null;
  if (d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export function toIsoDate(parts: WheelDate): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(parts.y).padStart(4, "0")}-${pad(parts.m)}-${pad(parts.d)}`;
}

/** Keep a day inside the month it now belongs to (31 January -> 28/29 February). */
export function clampDay(y: number, m: number, d: number): number {
  const last = daysInMonth(y, m);
  return Math.min(Math.max(1, d), last);
}

export function compareIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Year range the wheel offers: the field's own min/max when it has them, otherwise a wide window. */
export function wheelYearRange(min?: string | null, max?: string | null, today: Date = new Date()): { from: number; to: number } {
  const thisYear = today.getUTCFullYear();
  const from = parseIsoDate(min)?.y ?? thisYear - 60;
  const to = parseIsoDate(max)?.y ?? thisYear + 10;
  return { from: Math.min(from, to), to: Math.max(from, to) };
}

/** Which row a scroll offset has settled on. */
export function snapIndex(scrollTop: number, itemHeight: number = WHEEL_ITEM_HEIGHT, count?: number): number {
  const raw = Math.round((scrollTop || 0) / itemHeight);
  const i = Math.max(0, raw);
  return typeof count === "number" ? Math.min(i, Math.max(0, count - 1)) : i;
}

/** Scroll offset that puts a row in the middle of the window. */
export function centerScrollTop(index: number, itemHeight: number = WHEEL_ITEM_HEIGHT): number {
  return Math.max(0, index) * itemHeight;
}

/** Arrow keys and the mouse wheel move one row at a time, clamped to the column. */
export function stepIndex(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, index + delta));
}

/** True when the browser can run the wheel; otherwise the field keeps the native date input. */
export function supportsWheelPicker(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const probe = document.createElement("div");
  return "scrollSnapType" in probe.style || typeof (probe.style as unknown as Record<string, unknown>).scrollSnapType === "string";
}

/** The date a field should start on when it has no value yet. */
export function defaultWheelDate(min?: string | null, max?: string | null, today: Date = new Date()): WheelDate {
  const parts = parseIsoDate(toIsoDate({ y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() }))
    ?? { y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() };
  const iso = toIsoDate(parts);
  const minParts = parseIsoDate(min);
  const maxParts = parseIsoDate(max);
  if (minParts && compareIso(iso, toIsoDate(minParts)) < 0) return minParts;
  if (maxParts && compareIso(iso, toIsoDate(maxParts)) > 0) return maxParts;
  return parts;
}

/** Days the field's own min/max rule out, so the wheel cannot offer a rejected date. */
export function isDisabledDay(y: number, m: number, d: number, min?: string | null, max?: string | null): boolean {
  const iso = toIsoDate({ y, m, d });
  if (min && compareIso(iso, min) < 0) return true;
  if (max && compareIso(iso, max) > 0) return true;
  return false;
}
