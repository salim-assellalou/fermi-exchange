# Server

`packages/server` is one Node process. It runs an HTTP server that serves the built web client and
a WebSocket endpoint at `/ws` that carries the game, and it holds guest accounts, the lobby, live
tables, quick match, the question bank and ratings.

## Run it

```bash
npm ci && npm run build
npm start
```

| Variable        | Default                                       | Meaning                                                                                                                                                                                                          |
| --------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`          | 8787                                          | port to listen on                                                                                                                                                                                                |
| `DATA_DIR`      | `./data`                                      | where players and finished matches are stored                                                                                                                                                                    |
| `QUESTION_BANK` | `data/bank.json`, which `npm run build` makes | JSON file holding the question bank                                                                                                                                                                              |
| `CLIENT_DIR`    | `packages/client/dist` if it exists           | built client to serve                                                                                                                                                                                            |
| `SECONDS`       | `45,60,90`                                    | time controls offered, in seconds per question                                                                                                                                                                   |
| `TRUST_PROXY`   | off                                           | set to `1` behind a reverse proxy that appends to `X-Forwarded-For`, so sign-in limits count the visitor's address and not the proxy's. The last entry of the header is used, which is the one your proxy added. |

`GET /healthz` answers `ok`. Every other path serves the client, with `index.html` for unknown
paths.

## The question bank

Without `QUESTION_BANK` the server uses `data/bank.json`, which `npm run build` makes, and it
stops with a message if that file is missing. Every table draws from the bank, in the category
its host picked. A replay, which holds answers, is given only to someone who played
that match.

The bank holds 1,322 questions built from open datasets, as `docs/question-bank.md` describes. Any JSON file of this shape works.

```json
[
  {
    "id": "eiffel",
    "text": "Height of the Eiffel Tower, antennas included",
    "unit": "metres",
    "answer": 330,
    "note": "Since a 2022 antenna was added",
    "difficulty": 1
  }
]
```

`id`, `text`, `unit` and a positive `answer` are required. A multiple-choice question instead
has `options`, a list of two or more choices, and `answer` is the index of the right one
(`"options": ["Berlin", "Bern", "Brussels", "Paris"], "answer": 3`). `note` is shown at
settlement. `difficulty` widens the table bots' error on that question. `source` is kept for the
maintainer and never sent to a client. The server refuses to start on a malformed bank.

## The browser version

`.github/workflows/pages.yml` builds the client with `VITE_OFFLINE=1`, which never looks for a
server and runs every table in the page against the bots, puts the bank next to it as
`bank.json`, and publishes both on GitHub Pages on every push to `main`. It needs Pages
switched on once, under Settings, Pages, with GitHub Actions as the source. Nothing there is
rated, and every answer ships with the page.

The same build works from any static host or straight from disk.

```bash
VITE_OFFLINE=1 npm run build
cp data/bank.json packages/client/dist/bank.json
```

## What a client is told, and when

- When a question opens, a client gets its text, unit, scale and closing time, and not its
  answer.
- While it trades, a client gets the book (price levels and quantities, no names), the tape (who
  traded with whom, at what price), and its own player's position, average cost, realized points
  and open orders with the quantity ahead of each.
- At settlement, a client gets the answer, its note or source sentence, and every player's
  result.

The answer leaves the server in the settlement message and nowhere else, and a test reads every
message of a match to check that.

## What the server checks

Everything a client sends is untrusted.

- A message over 64 kB closes the connection. A message that is not a JSON object, or has an
  unknown type, gets an error and changes nothing.
- Each connection may send 30 messages a second with a burst of 60. Beyond that it is told to
  slow down and the message is dropped.
- Names are cut to 20 characters after control and invisible characters are removed.
- Orders are validated by the engine, which checks the side, a price within the grid's range, a
  whole quantity from 1 to 1,000,000 and at most 200 resting orders per player.
- Only the host can add bots or start a table, and only before it starts.

## Accounts

A connection's first message is `hello`, once. It creates a guest with a random id, a random
24-byte token and a name. The client keeps the token in the browser's local storage and sends
it on the next visit. A player who reconnects with their token during a match is put back at
their seat with the open question, the book and their orders.

A guest who has not played lives in memory only and is forgotten 30 minutes after their last
connection closes, so visitors and crawlers leave nothing behind. A guest is written to disk
once they have played a match.

A guest becomes an account with `register`, which takes a sign-in name (3 to 20 letters, digits
or underscores, unique without regard to case) and a password of 8 to 200 characters. The account
keeps the guest's rating and matches. `login` from any device then switches that connection to
the account, and `logout` puts it back on a fresh guest. `set_password` changes the password,
gives the account a new token and closes its other connections.

- Passwords are hashed with scrypt (Node's defaults, N = 16384, r = 8, p = 1) and a 16-byte
  random salt. Only the salt and the 32-byte key are stored, in `players.json`.
- `login` gives the same answer, after the same work, for a wrong password and an unknown
  name. `register` does say when a name is taken, and that counts towards the limit below.
- Limits are per address, never per name, so nobody can lock an account by guessing at it. Ten
  failed sign-ins in 15 minutes lock sign-in for that address, and an address gets 30 password
  requests of any kind (register, sign in, change password) per 15 minutes.
- At most four password operations run at once, and a fifth is told to try again.
- A sign-in name is shown to its owner only. The leaderboard shows display names.
- Someone who forgets their password keeps playing on the devices that still hold the token.

## Tables

A table is opened by a host with a time control, a category, optional bots and a seat limit (6 by
default, up to 30). Public tables are listed in the lobby. Private ones are joined with their
four-letter code, or by opening `#join-CODE` on the site. Someone who opens a table that has
already started watches it.

A table is rated when it is public or comes from quick match. Private tables are unrated.

A host has one table at a time. Opening another closes the one still waiting, and is refused
while the one they host is playing. A table needs at least two seats to start, and the server
holds at most 2,000 tables. Twenty wrong codes in a minute stop a connection from trying
more.

A table left in the lobby is closed 30 seconds after its host disconnects. A finished table is
kept for 10 minutes so players can read the result, then dropped.

Between questions the answer stays up for 8 seconds, or until every seated person has pressed
"Next question".

## Quick match

`queue` puts a player in line for a rated table of four at one time control
(`packages/server/src/matchmaking.ts`). Whoever has waited longest picks first and takes the
closest-rated players inside their band.

- The band starts at 100 rating points and widens by 50 every 5 seconds, up to 400.
- Four players inside the band sit down at once.
- A smaller group starts once its longest wait reaches 5 seconds.
- A player nobody matched is seated after 15 seconds.
- Empty seats go to the bots rated closest to the players' average.

Leaving the queue, opening or joining a table, or losing the last connection takes a player
out of the queue.

## Ratings

Glicko-2 (Glickman, "Example of the Glicko-2 system"), with new players at 800, deviation 350
and volatility 0.06, and τ = 0.5. A table of N seats is scored as a head-to-head result against
each other seat, each weighted 1/(N−1), so one table moves a rating about as much as one
two-player game. A better average place counts 1 and a worse one 0. On equal averages more
questions won counts 1, and a full tie counts 0.5.

Bots enter with their fixed rating and a deviation of 0, and their ratings never move. A player
who leaves a match still settles, ranks below everyone who stayed and takes the loss. Nobody
gains rating from a player who left without making a single trade, so a throwaway guest cannot
sit down, leave and hand a win over.

The leaderboard lists players by rating. The ± shown is twice the deviation.

## Points passed between accounts

Two friends could pass points by having one sell the other something far below what it is worth.
After every rated match the server replays it (`packages/server/src/collusion.ts`) and stores,
for each pair of people, how many lots they traded with each other, how many of those were far
from the rest of the book, and how many points moved between them. Points here are
100 × ln(answer ÷ price) a lot on a number market, so they mean the same on every question
whatever its units, and answer − price on a yes/no or multiple-choice market.

A pair is **flagged** in a match when all four of these hold.

- They traded at least 4 lots with each other.
- Each did at least half of all their trading with the other.
- At least half of those lots traded far from the book, meaning a price 2× above or below the
  middle of the other players' best bid and ask on a number market, or 25 points away on a
  yes/no or multiple-choice market.
- At least 100 points moved between them.

Across matches, a pair is **one-way** when they shared at least three rated matches and the
same account gained from the other in every one, by 300 points or more in total.

This is the report on the three made-up matches of the report's own test.

```bash
npm run report -- data
# 3 matches in data, 3 rated
#
# Flagged matches: 1
#   2026-12-02T12:00  m0  Taker gained 400 from Feeder: 6 lots between them, 6 far from the book
#
# One-way pairs: 1
#   Taker gained 1250 from Feeder over 3 matches, every one in the same direction; 1 flagged
```

Nothing is done automatically with a flag, so ratings do not change and nobody is banned.

The replay behind the measures takes under a second for the heaviest match the message limit
allows two to twelve players to produce, and runs at the end of the match on the same thread
as the tables.

## Storage

`DATA_DIR/players.json` holds every account, and every guest who has played, and is rewritten
when one changes. `DATA_DIR/matches/<id>.json` holds one finished match, with its seats,
questions and answers, results, rating changes, pair measures and the logged inputs from which
the client replays it through the engine. `DATA_DIR/matches.json` is the index.

Each file is written under a temporary name and renamed into place, so a crash mid-write
leaves the previous version. A `players.json` that exists but cannot be parsed stops the
server from starting, because carrying on would replace every account with an empty list. A
single unreadable match file is skipped with a line in the log. Run one server process per data
directory.

## Protocol

The client and server exchange JSON messages over the WebSocket, and the types are in
`packages/protocol/src/index.ts`.

| Client sends                                                           | Purpose                                                                 |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `hello` (token?, name?)                                                | sign in as a guest, and must come first                                 |
| `rename`                                                               | change the display name                                                 |
| `register`, `login`, `logout`, `set_password`                          | accounts                                                                |
| `queue` (seconds), `leave_queue`                                       | quick match                                                             |
| `create_table` (seconds, bots, category?, private?, maxSeats?, start?) | open a table                                                            |
| `join` (table id or code)                                              | sit down, or watch a table that has started                             |
| `add_bot`, `start`                                                     | host only, before the start                                             |
| `place` (side, price, qty, contract?), `cancel`, `cancel_all`          | trade, with `contract` picking the option on a multiple-choice question |
| `ready`                                                                | skip the rest of the answer screen                                      |
| `leave`                                                                | leave the table or the match                                            |
| `get_leaderboard`, `get_history`, `get_replay`                         | read ratings and finished matches                                       |

| Server sends                       | Purpose                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `welcome`, `profile`               | the account, its token and rating                                                                      |
| `lobby`                            | open public tables                                                                                     |
| `queue`                            | your place in the quick-match queue, or none                                                           |
| `table`, `seats`                   | the table you are at and who sits where                                                                |
| `question`, `book`, `trade`, `own` | the open market and your own state, with one `book` and `own` per option on a multiple-choice question |
| `settled`, `match_end`, `rated`    | results                                                                                                |
| `reject`, `error`                  | a refused order, or a refused request                                                                  |
| `leaderboard`, `history`, `replay` | answers to the `get_` requests                                                                         |

## Deploying

The server is one process and one data directory.

- Put it behind a reverse proxy that terminates TLS and forwards WebSocket upgrades on `/ws`.
  The client connects to the host that served it, with `wss` when the page is `https`.
- Keep `DATA_DIR` on a disk that survives restarts.
- Run exactly one process per data directory.
- Load your own bank with `QUESTION_BANK`.

The repository includes a `Dockerfile`.

```bash
docker build -t fermi-exchange .
docker run -p 8787:8787 -v fermi-exchange-data:/data fermi-exchange
```

The image builds the question bank, so it starts with all 1,322 questions, and it is about
330 MB. The server runs as the unprivileged `node` user and writes its data
under `/data`. The `image` job in CI builds it, starts it and checks that it serves the client.

Behind a proxy, set `TRUST_PROXY=1` and make sure the proxy appends the client's address to
`X-Forwarded-For`, as nginx's `proxy_add_x_forwarded_for` does. Without it every visitor shares
the proxy's address and one person's failed sign-ins lock everyone out.

To serve the client from somewhere else, such as a static host, build it with
`VITE_SERVER_URL=wss://your-server/ws`.
