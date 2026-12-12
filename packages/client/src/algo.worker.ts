// Runs a league tournament for the bot typed into the Algo screen, off the main thread so a
// bot that loops forever freezes only this worker, which the page then terminates.
import {
  BENCHMARKS,
  type Entry,
  guarded,
  type Health,
  LEAGUE_NOISE,
  runTournament,
  toScript,
} from "../../league/src/index.ts";

interface Request {
  source: string;
  tables: number;
  seed: number;
}

const scope = self as unknown as {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent<Request>) => void) | null;
};

scope.onmessage = (event) => {
  const { source, tables, seed } = event.data;
  try {
    const create = new Function(
      `"use strict"; let __create; ${toScript(source)}\n; return __create;`,
    )() as () => Record<string, (arg: unknown) => unknown>;
    const health: Health = { errors: 0, lastError: null };
    const mine: Entry = {
      id: "yours",
      name: "Your bot",
      benchmark: false,
      noise: LEAGUE_NOISE,
      make: () => {
        const bot = create();
        return guarded(
          (method, json) => JSON.stringify(bot[method]?.(JSON.parse(json)) ?? null),
          health,
        );
      },
      errors: () => health.errors,
    };
    mine.make(() => 0.5);
    if (health.errors > 0) throw new Error(health.lastError ?? "the bot failed to start");
    const ladder = runTournament({
      entries: [mine, ...BENCHMARKS],
      tables,
      seed,
      onTable: (done) => {
        if (done % 10 === 0) scope.postMessage({ type: "progress", done, tables });
      },
    });
    scope.postMessage({ type: "done", ladder, lastError: health.lastError });
  } catch (error) {
    scope.postMessage({ type: "error", message: String((error as Error)?.message ?? error) });
  }
};
