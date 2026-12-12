// Runs a league bot's source inside a Node vm context: its own globals, no require, no
// process, no network or file APIs, a seeded Math.random and a time limit per call.
//
// Node's vm is not a hard security boundary. Here nothing from the host is reachable inside
// the context (no host object, no host function), only JSON strings cross it, and promise
// callbacks run under the same time limit; the known ways out are tested. Unknown ones may
// exist, so in CI the tournament for a pull request runs with a read-only token and no
// secrets. Do not run bots you have not read on a machine that holds anything else.
import vm from "node:vm";
import type { Rng } from "../../engine/src/index.ts";
import { guarded, type Health, LEAGUE_NOISE, toScript } from "./source.ts";
import type { Entry } from "./tournament.ts";

/** Wall-clock milliseconds one onRound or onTick call may take. */
export const CALL_BUDGET_MS = 50;
/** After this many failed calls at one table a bot sits the rest of that table out. */
export const MAX_FAILED_CALLS = 3;

export function sandboxedEntry(id: string, source: string): Entry {
  const script = new vm.Script(`${toScript(source)}\n;`, { filename: `bots/${id}.js` });
  const callRound = new vm.Script("JSON.stringify(__bot.onRound(JSON.parse(__arg)) ?? null)");
  const callTick = new vm.Script("JSON.stringify(__bot.onTick(JSON.parse(__arg)) ?? null)");
  const health: Health = { errors: 0, lastError: null };

  const make = (rng: Rng) => {
    // The sandbox object has no prototype and everything the bot can touch is created inside
    // the context. A host object or function in reach would hand the bot the host's Function
    // constructor through `.constructor`, and with it the whole process.
    const sandbox = Object.create(null) as { __arg: string };
    sandbox.__arg = "";
    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
      // Promise callbacks run inside the timed call, so a loop in one is stopped too.
      microtaskMode: "afterEvaluate",
    });
    // A seeded Math.random defined inside the context (mulberry32, as in the engine).
    const seed = Math.floor(rng() * 2 ** 32) >>> 0;
    vm.runInContext(
      `(() => {
        let a = ${seed};
        Math.random = () => {
          a = (a + 0x6d2b79f5) | 0;
          let t = Math.imul(a ^ (a >>> 15), 1 | a);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        globalThis.__create = null;
        globalThis.__bot = null;
      })()`,
      context,
    );
    try {
      script.runInContext(context, { timeout: 1000 });
      vm.runInContext("__bot = __create()", context, { timeout: 1000 });
    } catch (error) {
      health.errors += 1;
      health.lastError = String((error as Error)?.message ?? error).slice(0, 200);
    }
    // A bot that keeps failing (for one, by looping until the time limit) is not called again
    // at this table, so it cannot slow a tournament down by more than a few calls.
    const failedBefore = health.errors;
    return guarded((method, json) => {
      if (health.errors - failedBefore >= MAX_FAILED_CALLS) return "null";
      sandbox.__arg = json;
      return (method === "onRound" ? callRound : callTick).runInContext(context, {
        timeout: CALL_BUDGET_MS,
      });
    }, health);
  };

  // Building it once here reports a syntax error or a missing export before any table runs.
  make(() => 0.5);
  if (health.errors > 0) throw new Error(`bots/${id}.js failed to load: ${health.lastError}`);
  return { id, name: id, benchmark: false, noise: LEAGUE_NOISE, make, errors: () => health.errors };
}
