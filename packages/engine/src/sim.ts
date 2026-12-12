// Runs a whole match between bots in simulated time, from a seed. Used to calibrate the
// reference bots and to test the engine end to end; the algorithmic league runs on it.
import type { Bot, BotCommand } from "./bot.ts";
import {
  bookView,
  createMatch,
  DEFAULT_CONFIG,
  type Match,
  type MatchConfig,
  openQuestion,
  playerView,
  settle,
  step,
  submit,
} from "./match.ts";
import { mulberry32, normal, type Rng } from "./rng.ts";
import type { ScaleId } from "./scales.ts";
import type { Event, Player, Refusal } from "./types.ts";

export interface Seat {
  bot: Bot;
  /** Standard deviation of this seat's signal error, in log units. */
  noise: number;
}

export interface SimOptions {
  seats: Seat[];
  seed: number;
  /** Every question uses this scale; "log" unless given. */
  scale?: ScaleId;
  /** Simulated milliseconds between bot ticks. */
  tickMs?: number;
  config?: Partial<Omit<MatchConfig, "players">>;
}

export interface SimResult {
  match: Match;
  events: Event[];
  answers: number[];
  refusals: { player: Player; command: BotCommand; reason: Refusal }[];
}

/** Share of the log-scale noise a seat gets on a linear market, where prices run 1 to 99. */
export const LINEAR_NOISE = 0.25;

/** Draws a hidden answer and one private signal per seat. */
export function drawSignals(scale: ScaleId, answer: number, noises: number[], rng: Rng): number[] {
  return noises.map((noise) => {
    if (scale === "log") return answer * Math.exp(noise * normal(rng));
    const x = answer / 100 + noise * LINEAR_NOISE * normal(rng);
    return 100 * Math.min(0.98, Math.max(0.02, x));
  });
}

export function simulateMatch({
  seats,
  seed,
  scale = "log",
  tickMs = 250,
  config = {},
}: SimOptions): SimResult {
  const rng = mulberry32(seed);
  const match = createMatch({ ...DEFAULT_CONFIG, ...config, players: seats.length });
  const events: Event[] = [];
  const answers: number[] = [];
  const refusals: SimResult["refusals"] = [];
  const order = seats.map((_, seat) => seat);
  let now = 0;

  for (let q = 0; q < match.config.questions; q++) {
    // Hidden values are spread evenly over twelve orders of magnitude, like Fermi answers.
    const answer = scale === "log" ? 10 ** (rng() * 12) : rng() < 0.5 ? 0 : 100;
    answers.push(answer);
    events.push(...openQuestion(match, now, scale));
    const signals = drawSignals(
      scale,
      answer,
      seats.map((seat) => seat.noise),
      rng,
    );
    seats.forEach((seat, index) => {
      seat.bot.onRound({
        seat: index,
        players: seats.length,
        seconds: match.config.secondsPerQuestion,
        scale,
        signal: signals[index]!,
        noise: scale === "log" ? seat.noise : seat.noise * LINEAR_NOISE,
      });
    });

    while (match.phase === "trading") {
      now += tickMs;
      const closed = step(match, now);
      if (closed.length > 0) {
        events.push(...closed);
        break;
      }
      // A fresh random order each tick, so no seat always acts first.
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [order[i], order[j]] = [order[j]!, order[i]!];
      }
      for (const player of order) {
        const view = {
          timeLeft: (match.closesAt - now) / 1000,
          ...bookView(match),
          trades: match.tape,
          ...playerView(match, player),
        };
        for (const command of seats[player]!.bot.onTick(view)) {
          const result = submit(match, player, command, now);
          if (result.ok) events.push(...result.events);
          else refusals.push({ player, command, reason: result.reason });
        }
      }
    }
    events.push(...settle(match, answer, now));
  }
  return { match, events, answers, refusals };
}
