// The league: many seeded simulated tables between bots, then an Elo rating per bot with a
// bootstrap confidence interval. Pure, so it runs the same in CI and in the browser.
import {
  type Bot,
  mulberry32,
  pairScore,
  type Rng,
  simulateMatch,
} from "../../engine/src/index.ts";

export interface Entry {
  id: string;
  name: string;
  /** Reference bots sit in the ladder as fixed points of comparison. */
  benchmark: boolean;
  /** Standard deviation of the signal error this bot is given, in log units. */
  noise: number;
  /** Builds a fresh bot for one table. */
  make(rng: Rng): Bot;
  errors?(): number;
}

export interface LadderRow {
  id: string;
  name: string;
  benchmark: boolean;
  rating: number;
  /** 95% bootstrap interval of the rating. */
  low: number;
  high: number;
  /** Mean head-to-head score against everyone it sat with. */
  score: number;
  tables: number;
  errors: number;
}

export interface Ladder {
  seed: number;
  tables: number;
  seats: number;
  rows: LadderRow[];
}

export interface TournamentOptions {
  entries: Entry[];
  tables: number;
  seats?: number;
  seed: number;
  /** Id of the entry held at `anchorRating`; Elo fixes only differences. */
  anchor?: string;
  anchorRating?: number;
  onTable?(done: number): void;
}

type Result = [winner: number, loser: number, score: number];

function fit(results: Result[][], n: number, anchor: number, anchorRating: number): number[] {
  const won = Array.from({ length: n }, () => new Float64Array(n));
  const met = Array.from({ length: n }, () => new Float64Array(n));
  for (const table of results) {
    for (const [a, b, score] of table) {
      won[a]![b]! += score;
      met[a]![b]! += 1;
    }
  }
  const rating = new Array<number>(n).fill(anchorRating);
  for (let step = 0; step < 3000; step++) {
    for (let a = 0; a < n; a++) {
      if (a === anchor) continue;
      let gradient = 0;
      let games = 0;
      for (let b = 0; b < n; b++) {
        if (met[a]![b] === 0) continue;
        const expected = 1 / (1 + 10 ** ((rating[b]! - rating[a]!) / 400));
        gradient += won[a]![b]! - met[a]![b]! * expected;
        games += met[a]![b]!;
      }
      // A step scaled to the number of games converges at the same speed for every bot.
      if (games > 0) rating[a]! += (400 * gradient) / games;
    }
  }
  return rating;
}

export function runTournament(options: TournamentOptions): Ladder {
  const { entries, tables, seed } = options;
  const seats = Math.min(options.seats ?? 4, entries.length);
  if (seats < 2) throw new Error("a tournament needs at least two bots");
  const pick = mulberry32(seed);
  const results: Result[][] = [];
  const scoreSum = new Array<number>(entries.length).fill(0);
  const scoreCount = new Array<number>(entries.length).fill(0);
  const played = new Array<number>(entries.length).fill(0);

  for (let t = 0; t < tables; t++) {
    const order = entries.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(pick() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const seated = order.slice(0, seats);
    const tableSeed = seed + 1 + t;
    const { match } = simulateMatch({
      seats: seated.map((entry, i) => ({
        bot: entries[entry]!.make(mulberry32(tableSeed * 31 + i)),
        noise: entries[entry]!.noise,
      })),
      seed: tableSeed,
    });
    const table: Result[] = [];
    seated.forEach((a, i) => {
      played[a]! += 1;
      seated.forEach((b, j) => {
        if (i === j) return;
        const score = pairScore(match, i, j);
        table.push([a, b, score]);
        scoreSum[a]! += score;
        scoreCount[a]! += 1;
      });
    });
    results.push(table);
    options.onTable?.(t + 1);
  }

  const anchorId = options.anchor ?? "ivy";
  const anchor = Math.max(
    0,
    entries.findIndex((entry) => entry.id === anchorId),
  );
  const anchorRating = options.anchorRating ?? 400;
  const rating = fit(results, entries.length, anchor, anchorRating);

  // Bootstrap: refit on tables resampled with replacement, and read off the middle 95%.
  const resample = mulberry32(seed ^ 0x5bd1e995);
  const samples: number[][] = entries.map(() => []);
  for (let b = 0; b < 100; b++) {
    const drawn = results.map(() => results[Math.floor(resample() * results.length)]!);
    fit(drawn, entries.length, anchor, anchorRating).forEach((r, i) => {
      samples[i]!.push(r);
    });
  }
  const rows = entries.map((entry, i): LadderRow => {
    const sorted = samples[i]!.sort((a, b) => a - b);
    return {
      id: entry.id,
      name: entry.name,
      benchmark: entry.benchmark,
      rating: Math.round(rating[i]!),
      low: Math.round(sorted[2]!),
      high: Math.round(sorted[97]!),
      score: Number((scoreSum[i]! / Math.max(1, scoreCount[i]!)).toFixed(3)),
      tables: played[i]!,
      errors: entry.errors?.() ?? 0,
    };
  });
  rows.sort((a, b) => b.rating - a.rating);
  return { seed, tables, seats, rows };
}
