# Fermi Exchange

A Fermi question is an estimation question, like the height of the Eiffel Tower. Traders get asked to "make a market" on them in interviews. Fermi Exchange is a game built on that. Each question opens an order book, and you trade it against bots or other people until the clock runs out. You can play by hand, or write an algorithm that plays for you.

Play in the browser against the bots at [salim-assellalou.github.io/fermi-exchange](https://salim-assellalou.github.io/fermi-exchange/).

![Trading the question "Capital of New Zealand"](docs/images/trading.png)

_The question is "Capital of New Zealand". The four cards at the top are the options, each with its best bid and offer, and the book below is Wellington's, bid 90 and offered 94. The player holds 4 Wellington contracts bought at an average of 92 and is quoting 90 bid, 97 offered._

## How it plays

Players post bids and offers and trade with each other. When the clock stops, every contract settles at the answer. Buying below the answer makes money, buying above it loses.

Take "Height of the Eiffel Tower, antennas included". The answer is 330 metres. If you buy one contract at 300, you make 30 points, and whoever sold it to you loses 30.

Some questions are multiple choice, like capitals. Each option gets its own book priced 1 to 99. The right one settles at 100 and the others at 0, so a price reads as a probability.

A match is five questions. Each question ranks the players by what they made on it, and the best average rank wins.

There are about 1,300 questions in four categories, Capitals, Countries, Science and space, and General. They are built from open data.

## Write a bot

A bot is one JavaScript file. Each round it gets a noisy private estimate of the answer. Every 250 ms it sees the order book, the trades and its own position, and returns orders to place or cancel.

```js
export default function createBot() {
  return {
    onRound(info) {},
    onTick(view) {
      return [];
    },
  };
}
```

Paste a bot into the Algo page of the game. It plays 150 tables against the built-in bots and shows where it ranks. `npm run league` ranks every bot in the `bots/` folder.

`bots/example-quoter.js` is a working market maker to start from. Everything about writing a bot is in `bots/README.md`.

## Run it yourself

Run your own copy to play other people, for example friends on the same network. You need Node 22.18 or later.

```bash
git clone https://github.com/salim-assellalou/fermi-exchange && cd fermi-exchange
npm ci && npm run build
npm start
```

Then open http://localhost:8787, pick bots if you want them, and press **Open the market**. Others join your table with its four-letter code.

## Docs

| Topic                                                | Where                   |
| ---------------------------------------------------- | ----------------------- |
| How the market works (matching, settlement, scoring) | `docs/engine.md`        |
| Writing a bot                                        | `bots/README.md`        |
| Hosting the game                                     | `docs/server.md`        |
| Where the questions come from                        | `docs/question-bank.md` |

## License

[MIT](LICENSE)
