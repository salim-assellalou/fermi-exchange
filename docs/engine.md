# Engine

`packages/engine` is the order book and the scoring. It is a pure TypeScript package. It reads no
clock, network or storage, takes the time as an argument on every call, and receives a question's
answer only when that question settles. The same code runs on the server (live tables), in the
browser (practice mode and the Algo page) and in CI (the algo league).

## Rules it implements

| Rule           | Behaviour                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orders         | Limit orders only. An order that crosses the book trades immediately, and what is left rests.                                                                                                                                                                                                                                                                   |
| Priority       | Best price first, then the oldest order at that price. Trades happen at the resting order's price.                                                                                                                                                                                                                                                              |
| Price grid     | Three significant figures at every scale (330, 331, ... 999, 1000, 1010). A bid off the grid rounds down, an ask rounds up.                                                                                                                                                                                                                                     |
| Scales         | A number question trades on the `log` scale, named for its grid, with prices from 1e-9 to 1e99 that settle at the answer. Yes/no and multiple-choice markets trade on the `linear` scale, with whole prices from 1 to 99 that settle at 100 for yes and 0 for no.                                                                                               |
| Contracts      | A question is one contract with one book, or, for multiple choice, 2 to 8 contracts, each with its own book and its own accounts, all on the same clock. A `place` command names its contract, and orders in different contracts never trade with each other. Each contract settles at its own answer, and a player's question total is the sum over contracts. |
| Resting orders | Any number per player, up to `maxOpenOrders` (200) across the question's contracts.                                                                                                                                                                                                                                                                             |
| Quantity       | Whole lots from 1 to `maxQty` (1,000,000). No position limit.                                                                                                                                                                                                                                                                                                   |
| Self-trading   | Never. An incoming order that reaches the player's own resting order cancels that resting order, so the best bid stays below the best ask.                                                                                                                                                                                                                      |
| End of trading | When the clock runs out every resting order is cancelled and commands are refused.                                                                                                                                                                                                                                                                              |
| Leaving        | The player's orders are cancelled, their position still settles, and they rank after everyone who stayed.                                                                                                                                                                                                                                                       |

## Accounting

A lot bought at price p is worth (answer − p), in the question's own units, and the seller gets
the negative.

- During trading a player sees only position, average cost and realized P&L (`playerView`).
  Nothing is marked to market.
- Average cost is the mean of the entry prices of the open lots.
- Realized P&L comes from trades against the open position. Closing q lots at p against an
  average cost c banks q × (p − c) for a long position, and the negative for a short.
  A trade larger than the position closes it and opens the rest at the trade price.
- Settlement marks the open position to the answer V, for q × (V − c).
- The question total is realized plus settlement. With no cap this equals the sum of
  (V − price) over the player's trades, and the question totals sum to zero.
- `settleCapPerLot` (off by default) limits what one open lot can win or lose at settlement.
  It never touches realized P&L. With a cap on, a question is no longer exactly zero-sum.

## Placing

Amounts on different questions are in different units, so they are never added up. Each question
places the players by their question total, 1 for the most, and equal totals share the mean of
their places (two players level for first both get 1.5). A player's match score is their average
place, and the lowest wins. Equal averages go to the player who won more questions outright, and
if that is equal too it is a draw. Anyone who left ranks after everyone who stayed (`standings`,
`pairScore`).

## Using it

```ts
import {
  createMatch,
  DEFAULT_CONFIG,
  openQuestion,
  settle,
  step,
  submit,
} from "@fermi-exchange/engine";

const match = createMatch({ ...DEFAULT_CONFIG, players: 2 });
openQuestion(match, 0);
submit(match, 0, { kind: "place", side: "sell", price: 150, qty: 1 }, 1_000);
submit(match, 1, { kind: "place", side: "buy", price: 150, qty: 1 }, 2_000);
step(match, 60_000); // the clock has run out, so trading closes
settle(match, 330, 60_000); // player 1 makes +180, player 0 makes -180
```

Every call returns the events it caused (`order_accepted`, `fill`, `order_rested`,
`order_cancelled`, `trading_closed`, `settled`, `match_ended`), numbered in order. A refused
command returns a reason and changes nothing. `replay(config, inputs)` rebuilds a match from
its logged inputs and produces the same events.

## Bots and simulation

A bot implements two functions (`src/bot.ts`). `onRound(info)` receives a private estimate of
the answer and how noisy it is. `onTick(view)` receives the public book and tape plus the bot's
own position, average cost, realized P&L and open orders, and returns orders and cancels. Bots
get no answer and no mark-to-market, the same as a person.

`src/bots/reference.ts` holds the six reference bots (Ivy to Oracle) and a naive baseline.
They share one strategy and differ in estimate quality, confidence, learning rate, speed and
size. Each keeps its own risk limit of 10 lots, and the engine imposes none.

`simulateMatch({ seats, seed })` runs a whole match in simulated time. Hidden values spread over
twelve orders of magnitude, each seat gets one noisy signal, and the bots are ticked every 250
simulated milliseconds in a fresh random order. The same seed gives the same match, event for
event. `npm run calibrate` fits bot ratings from such tables.

## Bot ratings

Fitted from 3,000 simulated four-seat tables (5 questions, 60 s each), seed 20261202, run on
2026-12-10. Each table seats four players drawn from the six reference bots and the naive
baseline (an estimate that typically misses by x7.57 and never updates). A match counts as a head-to-head result
against each other player at the table. Ratings are Elo, with Ivy held at 400.

| Player         | Typical starting miss | Fitted rating | Score against naive | Score against next weaker |
| -------------- | --------------------- | ------------- | ------------------- | ------------------------- |
| Naive baseline | x7.57                 | 385           | -                   | -                         |
| Ivy            | x3.85                 | 400           | 0.508               | -                         |
| Arno           | x2.57                 | 490           | 0.661               | 0.620 vs Ivy              |
| Tess           | x1.90                 | 589           | 0.773               | 0.669 vs Arno             |
| Sami           | x1.50                 | 694           | 0.865               | 0.693 vs Tess             |
| Dana           | x1.27                 | 792           | 0.915               | 0.662 vs Sami             |
| Oracle         | x1.11                 | 944           | 0.942               | 0.747 vs Dana             |

Markets averaged 10.4 trades and 16.6 lots per question. The full output, with a SHA-256 of the
engine sources, is in `results/bot-ratings.json`.

Ivy is barely ahead of the naive baseline (0.508). Her estimate is better, and her overconfidence
and size give most of that back.
