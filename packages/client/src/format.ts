import type { ScaleId } from "../../engine/src/index.ts";

/** A price or an answer, short enough for a ladder cell: 330, 1.25M, 8.06e67. */
export function fmtPrice(n: number, scale: ScaleId = "log"): string {
  if (!Number.isFinite(n)) return "–";
  if (scale === "linear") return String(Math.round(n * 10) / 10);
  const a = Math.abs(n);
  if (a >= 1e15 || (a > 0 && a < 0.001)) return n.toExponential(2).replace("e+", "e");
  for (const [size, suffix] of [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
  ] as const) {
    if (a >= size) return `${Number((n / size).toPrecision(4))}${suffix}`;
  }
  return Number(n.toPrecision(4)).toLocaleString("en-US", { maximumFractionDigits: 6 });
}

/** The true answer in full, for the settlement screen. */
export function fmtAnswer(n: number, scale: ScaleId): string {
  if (scale === "linear") return n >= 50 ? "Yes" : "No";
  if (Math.abs(n) >= 1e15)
    return n.toExponential(3).replace("e+", " × 10^").replace(/(\d)e/, "$1 × 10^");
  return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

/** Signed points, in the question's own units: +79, −1.2M, +0.004, 0. */
export function fmtPoints(x: number): string {
  if (Math.abs(x) < 1e-9) return "0";
  return `${x > 0 ? "+" : "−"}${fmtPrice(Math.abs(x))}`;
}

export const pointsClass = (x: number) => (x > 1e-9 ? "pos" : x < -1e-9 ? "neg" : "");

/** An average place: 1, 1.5, 2.33; a dash before any question has settled. */
export const fmtPlace = (x: number) => (x > 0 ? String(Number(x.toFixed(2))) : "–");

/** Reads what a player types: 330, 1,250, 3.5k, 2m, 1.2e9, 8.2 billion. */
export function parsePrice(text: string): number {
  const s = text
    .trim()
    .toLowerCase()
    .replace(/[,\s_]/g, "");
  const m = s.match(/^(\d*\.?\d+(?:e[+-]?\d+)?)(k|m|b|t|thousand|million|billion|trillion)?$/);
  if (!m) return Number.NaN;
  const power =
    { k: 3, m: 6, b: 9, t: 12, thousand: 3, million: 6, billion: 9, trillion: 12 }[m[2] ?? ""] ?? 0;
  const digits = m[1]!;
  // Appending the exponent to the text keeps 2.5m exact; text that already has one is scaled.
  return digits.includes("e") ? Number(digits) * 10 ** power : Number(`${digits}e${power}`);
}

export const ordinal = (n: number) =>
  `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;
