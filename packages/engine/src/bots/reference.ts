// The six reference bots. They share one strategy and differ in how good their estimate is
// (`noise`), how much they trust it (`confidence`), how fast they learn from the market
// (`update`), how often they act (`delay`) and how big they trade (`size`).
import type { Level } from "../book.ts";
import type { Bot, BotCommand, MarketView, RoundInfo } from "../bot.ts";
import type { Rng } from "../rng.ts";

export interface ReferenceDef {
  id: string;
  name: string;
  /** Typical error of the bot's own estimate when it plays a Fermi question, in log units. */
  noise: number;
  /** Believed error divided by true error; below 1 the bot is overconfident. */
  confidence: number;
  /** Weight given to what the book and the tape show. */
  update: number;
  /** Seconds between actions, drawn uniformly from this range. */
  delay: [number, number];
  size: number;
  /** The bot's own risk limit. The engine has none. */
  maxPosition: number;
  /** Fixed rating from the seeded calibration (results/bot-ratings.json). */
  rating: number;
}

export const REFERENCE_BOTS: ReferenceDef[] = [
  {
    id: "ivy",
    name: "Ivy",
    noise: 2.0,
    confidence: 0.45,
    update: 0.08,
    delay: [2.5, 5],
    size: 3,
    maxPosition: 10,
    rating: 400,
  },
  {
    id: "arno",
    name: "Arno",
    noise: 1.4,
    confidence: 0.55,
    update: 0.16,
    delay: [2, 4],
    size: 2,
    maxPosition: 10,
    rating: 490,
  },
  {
    id: "tess",
    name: "Tess",
    noise: 0.95,
    confidence: 0.7,
    update: 0.25,
    delay: [1.5, 3],
    size: 2,
    maxPosition: 10,
    rating: 589,
  },
  {
    id: "sami",
    name: "Sami",
    noise: 0.6,
    confidence: 0.85,
    update: 0.32,
    delay: [1.2, 2.5],
    size: 2,
    maxPosition: 10,
    rating: 694,
  },
  {
    id: "dana",
    name: "Dana",
    noise: 0.35,
    confidence: 0.95,
    update: 0.35,
    delay: [0.9, 2],
    size: 3,
    maxPosition: 10,
    rating: 792,
  },
  {
    id: "oracle",
    name: "Oracle",
    noise: 0.15,
    confidence: 1,
    update: 0.35,
    delay: [0.7, 1.5],
    size: 3,
    maxPosition: 10,
    rating: 944,
  },
];

/** A bot with a very poor estimate that never learns: the floor other ratings are read against. */
export const NAIVE_BOT: ReferenceDef = {
  id: "naive",
  name: "Naive baseline",
  noise: 3,
  confidence: 1,
  update: 0,
  delay: [2, 4],
  size: 1,
  maxPosition: 10,
  rating: 385,
};

export function makeReferenceBot(def: ReferenceDef, rng: Rng): Bot {
  let seat = 0;
  let seconds = 0;
  // The bot reasons in "x": ln(price) on the log scale, price / 100 on the linear scale, so
  // one strategy serves both. `k` rescales the constants that were tuned in log units.
  let linear = false;
  let k = 1;
  const toX = (price: number) => (linear ? price / 100 : Math.log(price));
  const toPrice = (x: number) => (linear ? Math.min(99, Math.max(1, 100 * x)) : Math.exp(x));
  let mu = 0; // believed x of the answer
  let sigma = 1; // believed error of mu
  let sigmaStart = 1;
  let seenTrades = 0;
  let nextAt = 0;

  return {
    onRound(info: RoundInfo) {
      seat = info.seat;
      seconds = info.seconds;
      linear = info.scale === "linear";
      k = linear ? 0.25 : 1;
      mu = toX(info.signal);
      sigma = sigmaStart = Math.max(0.06 * k, info.noise * def.confidence);
      seenTrades = 0;
      nextAt = 0.3 + rng() * def.delay[0];
    },

    onTick(view: MarketView): BotCommand[] {
      const elapsed = seconds - view.timeLeft;
      if (elapsed < nextAt) return [];
      nextAt = elapsed + def.delay[0] + rng() * (def.delay[1] - def.delay[0]);

      // Best prices offered by the other players: the bot's own orders say nothing new.
      const mine = new Map<string, number>();
      for (const o of view.orders) {
        mine.set(`${o.side}${o.price}`, (mine.get(`${o.side}${o.price}`) ?? 0) + o.qty);
      }
      const others = (levels: Level[], side: "buy" | "sell") => {
        for (const level of levels) {
          const qty = level.qty - (mine.get(`${side}${level.price}`) ?? 0);
          if (qty > 0) return { price: level.price, qty };
        }
        return null;
      };
      const bid = others(view.bids, "buy");
      const ask = others(view.asks, "sell");

      // Learn from the others' mid price and from trades the bot was not part of.
      let sum = 0;
      let count = 0;
      if (bid && ask) {
        sum += (toX(bid.price) + toX(ask.price)) / 2;
        count++;
      }
      for (const trade of view.trades.slice(seenTrades)) {
        if (trade.buyer === seat || trade.seller === seat) continue;
        sum += toX(trade.price);
        count++;
      }
      seenTrades = view.trades.length;
      if (count > 0) {
        const weight = (def.update * sigma * sigma) / (sigma * sigma + 0.36 * k * k);
        mu += weight * (sum / count - mu);
        sigma = Math.max(sigmaStart * 0.5, sigma * 0.97);
      }

      const roomToBuy = def.maxPosition - view.position;
      const roomToSell = def.maxPosition + view.position;
      const edge = Math.max(0.05 * k, 0.5 * sigma);

      // Take a price that looks clearly wrong; size grows with how wrong it looks.
      if (ask && roomToBuy > 0 && toX(ask.price) < mu - edge) {
        const keen = 1 + Math.floor(((mu - toX(ask.price)) / sigma) * 2);
        const qty = Math.min(def.size, keen, roomToBuy, ask.qty);
        return [{ kind: "place", side: "buy", price: ask.price, qty }];
      }
      if (bid && roomToSell > 0 && toX(bid.price) > mu + edge) {
        const keen = 1 + Math.floor(((toX(bid.price) - mu) / sigma) * 2);
        const qty = Math.min(def.size, keen, roomToSell, bid.qty);
        return [{ kind: "place", side: "sell", price: bid.price, qty }];
      }

      // Otherwise quote both sides around the estimate, leaning against the position held.
      const half = Math.min(1.1 * k, Math.max(0.03 * k, 0.45 * sigma * (0.85 + 0.3 * rng())));
      const mid = mu - 0.03 * sigma * view.position;
      const commands: BotCommand[] = [{ kind: "cancelAll" }];
      if (roomToBuy > 0) {
        commands.push({
          kind: "place",
          side: "buy",
          price: toPrice(mid - half),
          qty: Math.min(def.size, roomToBuy),
        });
      }
      if (roomToSell > 0) {
        commands.push({
          kind: "place",
          side: "sell",
          price: toPrice(mid + half),
          qty: Math.min(def.size, roomToSell),
        });
      }
      return commands;
    },
  };
}
