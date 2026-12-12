// How a league bot is written and how its source becomes a bot. Shared by the Node sandbox
// (CI and the command line) and the browser sandbox (the "Algo" screen).
//
// A bot is one JavaScript file whose default export is a function returning
// { onRound(info), onTick(view) }. See bots/README.md.
import type { Bot, BotCommand, MarketView, RoundInfo } from "../../engine/src/index.ts";

/** Signal noise every submitted bot gets: within x1.5 of the truth about half the time. */
export const LEAGUE_NOISE = 0.6;
export const MAX_SOURCE_BYTES = 50_000;
export const MAX_COMMANDS_PER_TICK = 20;

/** Rewrites `export default` so the file can be evaluated as a plain expression statement. */
export function toScript(source: string): string {
  if (source.length > MAX_SOURCE_BYTES)
    throw new Error(`a bot is at most ${MAX_SOURCE_BYTES} characters`);
  if (!/export\s+default\s/.test(source))
    throw new Error("a bot file needs `export default function ...`");
  if (/\bimport\s*[({"'*]|\bimport\s+\w/.test(source))
    throw new Error("a bot cannot import anything");
  return source.replace(/export\s+default\s/, "__create = ");
}

/** Keeps only well-formed commands, so a bot cannot hand the engine anything unexpected. */
export function cleanCommands(raw: unknown): BotCommand[] {
  if (!Array.isArray(raw)) return [];
  const out: BotCommand[] = [];
  for (const c of raw.slice(0, MAX_COMMANDS_PER_TICK)) {
    if (c?.kind === "place" && (c.side === "buy" || c.side === "sell")) {
      out.push({ kind: "place", side: c.side, price: Number(c.price), qty: Number(c.qty) });
    } else if (c?.kind === "cancel") {
      out.push({ kind: "cancel", orderId: Number(c.orderId) });
    } else if (c?.kind === "cancelAll") {
      out.push({ kind: "cancelAll" });
    }
  }
  return out;
}

export interface Health {
  /** Calls that threw or ran over their time budget. */
  errors: number;
  lastError: string | null;
}

/**
 * Wraps a bot so that a throw or a timeout costs it that call and nothing else. `call` runs
 * one method with JSON in and JSON out; how it isolates the bot is up to the sandbox.
 */
export function guarded(
  call: (method: "onRound" | "onTick", json: string) => string,
  health: Health,
): Bot {
  const safe = (method: "onRound" | "onTick", arg: RoundInfo | MarketView): unknown => {
    try {
      return JSON.parse(call(method, JSON.stringify(arg)) || "null");
    } catch (error) {
      health.errors += 1;
      health.lastError = String((error as Error)?.message ?? error).slice(0, 200);
      return null;
    }
  };
  return {
    onRound: (info) => {
      safe("onRound", info);
    },
    onTick: (view) => cleanCommands(safe("onTick", view)),
  };
}
