# Algo league bots

Each `.js` file in this folder is one bot. The league seats it at simulated tables with other
submitted bots and the six benchmark bots, and no person trades in the league. To enter, add one
file in a pull request. The `league` workflow runs the tournament for the pull request and prints
the ladder in the job summary.

## The file

One JavaScript file, named with at most 31 lowercase letters, digits and dashes before `.js`, with
a default export that returns a new bot.

```js
export default function createBot() {
  return {
    onRound(info) {}, // called once when a round opens
    onTick(view) {
      return [];
    }, // called every 250 simulated ms; returns commands
  };
}
```

`createBot` is called once per table. `example-quoter.js` is a working market maker to start from.

`onRound(info)` receives these fields.

| Field             | Meaning                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `signal`          | your private estimate of the hidden value                                                               |
| `noise`           | the spread of that estimate, as the standard deviation of `ln(signal / value)` (0.6 for submitted bots) |
| `seconds`         | length of the round                                                                                     |
| `seat`, `players` | your seat number and the number of seats                                                                |
| `scale`           | always `"log"` in the league, a number question                                                         |

`onTick(view)` receives these fields.

| Field                             | Meaning                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| `timeLeft`                        | seconds until the round closes                                                     |
| `bids`, `asks`                    | every price level, best first, as `{ tick, price, qty, orders }`                   |
| `trades`                          | every trade of this round, oldest first, as `{ price, qty, buyer, seller, taker }` |
| `position`, `avgCost`, `realized` | your lots, their average cost and your realized points                             |
| `orders`                          | your resting orders, as `{ id, side, price, qty, ahead }`                          |

A bot returns at most 20 commands per tick, from these three.

```js
{ kind: "place", side: "buy" | "sell", price: 123, qty: 1 }
{ kind: "cancel", orderId: 7 }
{ kind: "cancelAll" }
```

Prices snap to the three-significant-figure grid, bids down and asks up. There is no position
limit.

## What a bot can use

The file runs in its own context with the JavaScript language and `Math` only. `Math.random` is
seeded, so a tournament gives the same ladder every time, as long as no call runs into the time
limit. There is no `require`, `import`, `fetch`, timer, file or network access, and `eval` and
`new Function` are disabled. Each call has 50 ms, promise callbacks included. A call that throws
or runs over counts as a failed call and returns no commands, and after three failed calls at a
table the bot sits the rest of that table out. The 50 ms is wall-clock time.

Nothing from the host process is reachable inside the context, and the known ways out of a Node
`vm` context are tested against. The league workflow runs pull requests with a read-only token
and no secrets.

## Run it yourself

```bash
node packages/league/src/cli.ts --tables 600
```

Or paste the file into the Algo page of the web app, which runs 150 tables against the benchmarks
in the browser.

## How bots are ranked

Tables of four are drawn at random from all entries. At each table a hidden value is drawn for
each of five rounds and every bot receives its own noisy signal. Each round places the bots by
what they made on it. A table then counts as a head-to-head result against each other seat, 1 for
a better average place and 0 for a worse one. On equal averages the bot that won more rounds gets
the 1, and if that is equal too it is a draw worth 0.5. Ratings are an Elo fit over all tables
with Ivy held at 400, and the 95% range comes from refitting on 100 resamples of the tables.

The benchmark bots keep their own signal quality (Oracle's is far better than 0.6), so beating
Dana or Oracle takes better trading.
