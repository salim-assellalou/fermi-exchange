// Runs the live quote for the book on screen: holds the mid, the spread and the settings,
// feeds what the server reports to the rules in live.ts and sends the orders they ask for.
import { useEffect, useRef, useState } from "react";
import type { Level, ScaleId, Side } from "../../engine/src/index.ts";
import type { TradeInfo } from "../../protocol/src/index.ts";
import { parsePrice } from "./format.ts";
import {
  type AfterFill,
  bestOfOthers,
  freshLive,
  type Live,
  type MyFill,
  managedIds,
  nudgeMid,
  nudgeSpread,
  observe,
  type Quote,
  rearm,
  reconcile,
  type SideState,
  target,
} from "./live.ts";
import { quoteAround, SPREAD_RANGE } from "./quote.ts";
import type { Own } from "./state.ts";

export interface LiveSide {
  state: SideState;
  /** The price this side is meant to rest at, when the quote is valid. */
  wanted: number | null;
  /** Held back because it would trade at once with this price in the book. */
  heldBy: number | null;
}

export interface LiveQuote {
  on: boolean;
  midText: string;
  /** The mid the live quote is on; differs from the text until the player presses Enter. */
  mid: number;
  spread: number;
  afterFill: AfterFill;
  /** The quote the fields give: what is working when live, what Post quote would send when not. */
  preview: Quote | null;
  sides: Record<Side, LiveSide>;
  /** Ids of the orders the live quote has resting. */
  ids: number[];
  /** Why the live quote last stopped by itself, if it did. */
  note: string | null;
  setMidText(text: string): void;
  /** Moves a running quote to the mid in the text field. */
  commitMid(): void;
  setMid(value: number): void;
  setSpread(value: number): void;
  setAfterFill(value: AfterFill): void;
  nudge(midSteps: number, spreadSteps: number): void;
  start(): void;
  stop(): void;
  rearm(): void;
}

const show = (value: number) => String(Number(value.toPrecision(4)));
const pendingOnly = (state: SideState): SideState =>
  state.phase === "pending" ? state : { phase: "idle", notBefore: 0 };
const isPending = (live: Live) => live.buy.phase === "pending" || live.sell.phase === "pending";

export function useLiveQuote(input: {
  scale: ScaleId;
  /** The question on screen and which of its contracts: a new one starts with no quote. */
  question: number;
  contract: number;
  /** Orders can be sent: the player has a seat and trading is open. */
  active: boolean;
  connected: boolean;
  seat: number | null;
  qty: number;
  /** The player's account in each contract of the question. */
  owns: Own[];
  bids: Level[];
  asks: Level[];
  trades: TradeInfo[];
  place(side: Side, price: number, qty: number): void;
  cancel(orderId: number): void;
}): LiveQuote {
  const { scale, question, contract, active, connected, seat, qty, owns, bids, asks, trades } =
    input;
  const scope = `${question}:${contract}`;
  const orders = owns[contract]?.orders ?? [];
  const [mid, setMidState] = useState({ text: "", live: Number.NaN });
  const [spread, setSpread] = useState(SPREAD_RANGE[scale].start);
  const [afterFill, setAfterFill] = useState<AfterFill>("keep");
  const [on, setOn] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const machine = useRef<Live>(freshLive());
  // Orders sent just before the quote was stopped, to cancel as soon as the server shows them.
  const drain = useRef<{ question: number; contract: number; live: Live } | null>(null);

  // A new question or option starts with no quote; a spread in percent means nothing in points.
  const [seen, setSeen] = useState({ scope, scale });
  if (seen.scope !== scope) {
    setSeen({ scope, scale });
    setOn(false);
    setNote(null);
    setMidState({ text: "", live: Number.NaN });
    if (seen.scale !== scale) setSpread(SPREAD_RANGE[scale].start);
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: the scope is the trigger
  useEffect(() => {
    machine.current = freshLive();
  }, [scope]);

  const want = on ? quoteAround(scale, mid.live, spread) : null;
  const preview = on ? want : quoteAround(scale, parsePrice(mid.text), spread);

  // After every draw: read what the server reported, then send what the quote now needs.
  useEffect(() => {
    const now = Date.now();
    const late = drain.current;
    if (late) {
      if (late.question !== question || !active || !connected) {
        drain.current = null;
      } else {
        const read = observe(late.live, owns[late.contract]?.orders ?? [], [], now, "keep").live;
        for (const id of managedIds(read)) input.cancel(id);
        const rest = { ...read, buy: pendingOnly(read.buy), sell: pendingOnly(read.sell) };
        drain.current = isPending(rest) ? { ...late, live: rest } : null;
      }
    }
    if (!on) return;
    if (!connected) {
      machine.current = freshLive();
      setOn(false);
      setNote("The live quote stopped when the connection dropped. Check your open orders.");
      return;
    }
    if (!active) return;
    const fills: MyFill[] = [];
    for (const t of trades) {
      if (t.buyer === seat) {
        fills.push({ side: "buy", price: t.price, qty: t.qty, passive: t.taker !== seat });
      } else if (t.seller === seat) {
        fills.push({ side: "sell", price: t.price, qty: t.qty, passive: t.taker !== seat });
      }
    }
    const before = machine.current;
    const read = observe(before, orders, fills, now, afterFill);
    const others = bestOfOthers(bids, asks, read.live);
    const out = reconcile(read.live, want, qty, orders, fills, others, now);
    machine.current = out.live;
    for (const action of [...read.actions, ...out.actions]) {
      if (action.kind === "cancel") input.cancel(action.id);
      else input.place(action.side, action.price, action.qty);
    }
    if (out.live !== before) redraw((n) => n + 1);
  });

  const stop = () => {
    if (on && active && connected) {
      const live = machine.current;
      for (const id of managedIds(live)) input.cancel(id);
      const rest = { ...live, buy: pendingOnly(live.buy), sell: pendingOnly(live.sell) };
      if (isPending(rest)) drain.current = { question, contract, live: rest };
    }
    machine.current = freshLive();
    setOn(false);
    setNote(null);
  };
  const start = () => {
    const value = parsePrice(mid.text);
    if (!quoteAround(scale, value, spread)) return;
    // Orders still on their way from a quote stopped a moment ago become this quote's own.
    const late = drain.current;
    machine.current =
      late && late.question === question && late.contract === contract ? late.live : freshLive();
    drain.current = null;
    setMidState({ text: mid.text, live: value });
    setNote(null);
    setOn(true);
  };
  const again = () => {
    machine.current = rearm(machine.current);
    redraw((n) => n + 1);
  };
  const nudge = (midSteps: number, spreadSteps: number) => {
    if (midSteps !== 0) {
      setMidState((m) => {
        const from = on ? m.live : parsePrice(m.text);
        const value = nudgeMid(scale, from, midSteps);
        return Number.isFinite(value) ? { text: show(value), live: value } : m;
      });
    }
    if (spreadSteps !== 0) setSpread((s) => nudgeSpread(scale, s, spreadSteps));
  };

  // The keys act on the latest state without the listener being re-added on every draw.
  const keys = useRef({ stop, again, nudge });
  keys.current = { stop, again, nudge };
  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        keys.current.stop();
        return;
      }
      const el = event.target instanceof HTMLElement ? event.target : null;
      const kind = el instanceof HTMLInputElement ? el.type : "";
      const typing =
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        el?.isContentEditable === true ||
        (el instanceof HTMLInputElement && kind !== "range" && kind !== "checkbox");
      if (typing) return;
      const step = event.shiftKey ? 10 : 1;
      if (event.key === "ArrowUp") keys.current.nudge(step, 0);
      else if (event.key === "ArrowDown") keys.current.nudge(-step, 0);
      else if (event.key === "ArrowLeft") keys.current.nudge(0, -step);
      else if (event.key === "ArrowRight") keys.current.nudge(0, step);
      else if (event.key === "r" || event.key === "R") keys.current.again();
      else return;
      event.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [on]);

  const live = machine.current;
  const others = bestOfOthers(bids, asks, live);
  const side = (which: Side): LiveSide => {
    const wanted = want ? (which === "buy" ? want.bid : want.ask) : null;
    const held = wanted !== null && target(which, want, others) === null;
    return {
      state: live[which],
      wanted,
      heldBy: held ? ((which === "buy" ? others.ask : others.bid) ?? null) : null,
    };
  };

  return {
    on,
    midText: mid.text,
    mid: mid.live,
    spread,
    afterFill,
    preview,
    sides: { buy: side("buy"), sell: side("sell") },
    ids: on ? managedIds(live) : [],
    note,
    setMidText: (text) => setMidState((m) => ({ ...m, text })),
    commitMid: () =>
      setMidState((m) => {
        const value = parsePrice(m.text);
        return on && quoteAround(scale, value, spread) ? { text: m.text, live: value } : m;
      }),
    setMid: (value) => setMidState({ text: show(value), live: Number(show(value)) }),
    setSpread,
    setAfterFill,
    nudge,
    start,
    stop,
    rearm: again,
  };
}
