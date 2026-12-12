// Looks for points being passed between two accounts. The sign: two people who trade mostly
// with each other, at prices far from what everyone else is quoting, so that one of them
// reliably gains what the other loses.
//
// A flag is a reason for a person to look at a match, not a verdict: two honest players who
// disagree strongly can trip it. Nothing here changes a rating.
import {
  applyInput,
  createMatch,
  type Input,
  type MatchConfig,
  type ScaleId,
} from "../../engine/src/index.ts";

export interface PairStats {
  /** Seats, lower first. */
  a: number;
  b: number;
  /** Lots the two traded with each other. */
  lots: number;
  /** Of those, lots traded far from the rest of the book. */
  farLots: number;
  /** Of those, lots with nobody else quoting or trading to compare against. */
  unpricedLots: number;
  /** Share of each one's lots that was traded with the other. */
  shareA: number;
  shareB: number;
  /** Points `a` gained from `b` through their trades with each other. */
  transfer: number;
  flagged: boolean;
}

export interface CollusionRules {
  /** A pair needs at least this many lots between them to be flagged. */
  minLots: number;
  /** Each must have traded at least this share of their lots with the other. */
  minShare: number;
  /** At least this share of the pair's lots must be far from the book. */
  minFarShare: number;
  /** Points that must have moved between them. */
  minTransfer: number;
  /** Far on the log scale: a price this many times above or below the reference. */
  farFactor: number;
  /** Far on the linear scale: this many points from the reference. */
  farPoints: number;
}

export const COLLUSION: CollusionRules = {
  minLots: 4,
  minShare: 0.5,
  minFarShare: 0.5,
  minTransfer: 100,
  farFactor: 2,
  farPoints: 25,
};

interface Resting {
  player: number;
  side: "buy" | "sell";
  price: number;
}

/**
 * What the rest of the table thought a contract was worth: the middle of the best bid and
 * ask among other players' orders, one side if only one is there, else the last trade that
 * did not involve both of the pair. Null when there is nothing to compare against.
 */
function reference(
  resting: Resting[],
  lastOther: number | null,
  a: number,
  b: number,
  scale: ScaleId,
): number | null {
  const others = resting.filter((order) => order.player !== a && order.player !== b);
  const bids = others.filter((o) => o.side === "buy").map((o) => o.price);
  const asks = others.filter((o) => o.side === "sell").map((o) => o.price);
  const bid = bids.length > 0 ? Math.max(...bids) : null;
  const ask = asks.length > 0 ? Math.min(...asks) : null;
  if (bid !== null && ask !== null) return scale === "log" ? Math.sqrt(bid * ask) : (bid + ask) / 2;
  return bid ?? ask ?? lastOther;
}

/**
 * Replays a match from its logged inputs and measures every pair of people in it.
 * `humans[seat]` says which seats are people.
 */
export function analyse(
  config: MatchConfig,
  inputs: Input[],
  humans: boolean[],
  rules: CollusionRules = COLLUSION,
): PairStats[] {
  const match = createMatch(config);
  const pairs = new Map<string, PairStats>();
  const lotsOf = humans.map(() => 0);
  /** Fills between two people, held until their question settles and the answer is known. */
  let pending: {
    a: number;
    b: number;
    qty: number;
    price: number;
    log: boolean;
    buyerIsA: boolean;
    contract: number;
  }[] = [];

  let lastTrades: Map<string, { price: number; seq: number }>[] = [];
  let tradeSeq = 0;

  const pairOf = (a: number, b: number): PairStats => {
    const key = `${a}:${b}`;
    let pair = pairs.get(key);
    if (!pair) {
      pair = {
        a,
        b,
        lots: 0,
        farLots: 0,
        unpricedLots: 0,
        shareA: 0,
        shareB: 0,
        transfer: 0,
        flagged: false,
      };
      pairs.set(key, pair);
    }
    return pair;
  };

  for (const input of inputs) {
    if (input.kind === "open") {
      applyInput(match, input);
      pending = [];
      lastTrades = [];
      continue;
    }
    if (input.kind === "settle") {
      const answers = Array.isArray(input.answer) ? input.answer : [input.answer];
      for (const fill of pending) {
        // Points per lot: 100 x ln(answer / price) on a number market, so the threshold means
        // the same on every question whatever its units; answer - price on the 1-99 scale.
        const answer = answers[fill.contract]!;
        const gain =
          fill.qty * (fill.log ? 100 * Math.log(answer / fill.price) : answer - fill.price);
        pairOf(fill.a, fill.b).transfer += fill.buyerIsA ? gain : -gain;
      }
      applyInput(match, input);
      continue;
    }
    if (input.kind !== "submit" || input.command.kind !== "place") {
      applyInput(match, input);
      continue;
    }
    const contract = input.command.contract ?? 0;
    const scale = match.scale;
    // Per pair of seats, the price and order of their latest trade in this contract, as it
    // stood before this order: the latest trade by any other pair is the fallback reference.
    lastTrades[contract] ??= new Map();
    const latest = lastTrades[contract];
    const fills: { key: string; price: number }[] = [];
    for (const event of applyInput(match, input)) {
      if (event.type !== "fill") continue;
      fills.push({
        key: `${Math.min(event.buyer, event.seller)}:${Math.max(event.buyer, event.seller)}`,
        price: event.price,
      });
      lotsOf[event.buyer]! += event.qty;
      lotsOf[event.seller]! += event.qty;
      if (!humans[event.buyer] || !humans[event.seller]) continue;
      const a = Math.min(event.buyer, event.seller);
      const b = Math.max(event.buyer, event.seller);
      const pair = pairOf(a, b);
      pair.lots += event.qty;
      // Only now, for a trade between two people, is the book looked at: the other players'
      // orders are the same before and after it, apart from any this order also traded with.
      const book = match.books[contract]!;
      const resting: Resting[] = [];
      for (const order of book.byId.values()) {
        if (order.player !== a && order.player !== b) {
          resting.push({
            player: order.player,
            side: order.side,
            price: scale.priceOf(order.tick),
          });
        }
      }
      let last: number | null = null;
      let newest = -1;
      for (const [key, trade] of latest) {
        if (key !== `${a}:${b}` && trade.seq > newest) {
          newest = trade.seq;
          last = trade.price;
        }
      }
      const ref = reference(resting, last, a, b, scale.id);
      if (ref === null) pair.unpricedLots += event.qty;
      else {
        const far =
          scale.id === "log"
            ? Math.abs(Math.log(event.price / ref)) >= Math.log(rules.farFactor)
            : Math.abs(event.price - ref) >= rules.farPoints;
        if (far) pair.farLots += event.qty;
      }
      pending.push({
        a,
        b,
        qty: event.qty,
        price: event.price,
        log: scale.id === "log",
        buyerIsA: event.buyer === a,
        contract,
      });
    }
    for (const fill of fills) latest.set(fill.key, { price: fill.price, seq: ++tradeSeq });
  }

  return [...pairs.values()].map((pair) => {
    const shareA = lotsOf[pair.a]! > 0 ? pair.lots / lotsOf[pair.a]! : 0;
    const shareB = lotsOf[pair.b]! > 0 ? pair.lots / lotsOf[pair.b]! : 0;
    const flagged =
      pair.lots >= rules.minLots &&
      Math.min(shareA, shareB) >= rules.minShare &&
      pair.farLots / pair.lots >= rules.minFarShare &&
      Math.abs(pair.transfer) >= rules.minTransfer;
    return {
      ...pair,
      shareA: Math.round(shareA * 1000) / 1000,
      shareB: Math.round(shareB * 1000) / 1000,
      transfer: Math.round(pair.transfer * 10) / 10,
      flagged,
    };
  });
}

export interface PairHistory {
  /** Player ids, in a fixed order. */
  a: string;
  b: string;
  matches: number;
  flagged: number;
  /** Points `a` gained from `b` over all their rated matches together. */
  transfer: number;
  /** Matches in which `a` gained from `b`, and the reverse. */
  aGained: number;
  bGained: number;
  /** True when one of them gained in every one of at least three matches, by 300 points in all. */
  oneWay: boolean;
}

/** Adds up what the stored matches say about each pair of players. */
export function pairHistories(
  matches: { players: (string | null)[]; pairs?: PairStats[]; rated: boolean }[],
): PairHistory[] {
  const histories = new Map<string, PairHistory>();
  for (const match of matches) {
    if (!match.rated) continue;
    for (const pair of match.pairs ?? []) {
      const first = match.players[pair.a];
      const second = match.players[pair.b];
      if (!first || !second || pair.lots === 0) continue;
      const swap = first > second;
      const [a, b] = swap ? [second, first] : [first, second];
      const transfer = swap ? -pair.transfer : pair.transfer;
      const key = `${a}|${b}`;
      const history = histories.get(key) ?? {
        a,
        b,
        matches: 0,
        flagged: 0,
        transfer: 0,
        aGained: 0,
        bGained: 0,
        oneWay: false,
      };
      history.matches += 1;
      history.flagged += pair.flagged ? 1 : 0;
      history.transfer += transfer;
      if (transfer > 0) history.aGained += 1;
      if (transfer < 0) history.bGained += 1;
      histories.set(key, history);
    }
  }
  return [...histories.values()]
    .map((h) => ({
      ...h,
      transfer: Math.round(h.transfer * 10) / 10,
      oneWay:
        h.matches >= 3 &&
        Math.abs(h.transfer) >= 300 &&
        (h.aGained === h.matches || h.bGained === h.matches),
    }))
    .sort((x, y) => y.flagged - x.flagged || Math.abs(y.transfer) - Math.abs(x.transfer));
}
