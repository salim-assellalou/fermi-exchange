import { useEffect, useState } from "react";
import { REFERENCE_BOTS } from "../../engine/src/index.ts";

/** Re-renders on a timer and returns the current time. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export const BOT_LOOK: Record<string, { colour: string; blurb: string; title: string }> = {
  ivy: {
    colour: "#b97a14",
    title: "Intern",
    blurb: "Trusts her gut, trades size, rarely updates.",
  },
  arno: {
    colour: "#3f8a52",
    title: "Analyst",
    blurb: "Right order of magnitude a bit over half the time.",
  },
  tess: { colour: "#2f6fb5", title: "Trader", blurb: "Takes prices that look wrong to her." },
  sami: {
    colour: "#6a48a8",
    title: "Senior trader",
    blurb: "Usually within a factor of two from the start.",
  },
  dana: {
    colour: "#b23d34",
    title: "Head of desk",
    blurb: "Fast, tight, quick to pick off a bad quote.",
  },
  oracle: {
    colour: "#141414",
    title: "Knows things",
    blurb: "Within about 10% half the time before anyone trades.",
  },
};

export const BOTS = REFERENCE_BOTS;

export function useHash(): string {
  const [hash, setHash] = useState(() => location.hash.slice(1));
  useEffect(() => {
    const onChange = () => setHash(location.hash.slice(1));
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

export const go = (hash: string) => {
  location.hash = hash;
};
