import {
  createMatch,
  DEFAULT_CONFIG,
  type Event,
  type Match,
  openQuestion,
  submit,
} from "../src/index.ts";

/** A match with its first question already open at t = 0. */
export function table(players = 3, overrides: Partial<Match["config"]> = {}): Match {
  const match = createMatch({ ...DEFAULT_CONFIG, players, ...overrides });
  openQuestion(match, 0);
  return match;
}

let clock = 1;

/** Places a limit order and returns its events; fails the test if the engine refuses it. */
export function order(
  match: Match,
  player: number,
  side: "buy" | "sell",
  price: number,
  qty = 1,
): Event[] {
  const result = submit(match, player, { kind: "place", side, price, qty }, clock++);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.events;
}

export const fillsOf = (events: Event[]) =>
  events.flatMap((e) => (e.type === "fill" ? [[e.buyer, e.seller, e.price, e.qty]] : []));
