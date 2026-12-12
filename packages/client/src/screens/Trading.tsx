// The trading screen: the order book as a price ladder you click to trade on, an order
// ticket, your open orders and the tape. During trading it shows position, average cost and
// realized P&L only; open inventory is marked to the answer when the question settles.
import { useState } from "react";
import { places, SCALES, type ScaleId, type Side } from "../../../engine/src/index.ts";
import type { TradeInfo } from "../../../protocol/src/index.ts";
import {
  fmtAnswer,
  fmtPlace,
  fmtPoints,
  fmtPrice,
  ordinal,
  parsePrice,
  pointsClass,
} from "../format.ts";
import { SPREAD_RANGE } from "../quote.ts";
import { FLAT, type Game, type Round, type Send, type Session } from "../state.ts";
import { useNow } from "../ui.tsx";
import { type LiveQuote, type LiveSide, useLiveQuote } from "../useLiveQuote.ts";

const DEPTH = 8;

/** Points per lot a trade made, given the answer: the basis of the review labels. */
function perLot(trade: TradeInfo, seat: number, round: Round): number {
  const s = SCALES[round.question.scale];
  // A multiple-choice contract settles at 100 when its option is the right one, else at 0.
  const answer = round.question.options
    ? (trade.contract ?? 0) === round.settled.answer
      ? 100
      : 0
    : round.settled.answer;
  // Number questions are graded by how far the price was from the answer as a ratio, so the
  // labels mean the same on every question.
  const edge =
    round.question.scale === "log"
      ? 100 * Math.log(answer / trade.price)
      : s.value(answer) - s.value(trade.price);
  return (trade.buyer === seat ? 1 : -1) * edge;
}

const LETTERS = "ABCDEFGH";

/** The answer as the settlement screen shows it: a number, yes or no, or the right option. */
function answerText(question: { scale: ScaleId; options?: string[] }, answer: number): string {
  if (question.options) return `${LETTERS[answer]}. ${question.options[answer]}`;
  return fmtAnswer(answer, question.scale);
}
const grade = (x: number) =>
  x >= 50 ? "great" : x >= 0 ? "good" : x > -50 ? "inaccuracy" : "blunder";

function Ladder(props: {
  game: Game;
  scale: ScaleId;
  qty: number;
  readOnly: boolean;
  onPlace(side: Side, price: number): void;
  onCancel(ids: number[]): void;
}) {
  const { game, scale, qty, readOnly } = props;
  const mine = new Map<string, { qty: number; ids: number[] }>();
  for (const o of game.own.orders) {
    const key = `${o.side}:${o.price}`;
    const entry = mine.get(key) ?? { qty: 0, ids: [] };
    entry.qty += o.qty;
    entry.ids.push(o.id);
    mine.set(key, entry);
  }
  const asks = game.asks.slice(0, DEPTH).reverse();
  const bids = game.bids.slice(0, DEPTH);
  const most = Math.max(1, ...asks.map((l) => l.qty), ...bids.map((l) => l.qty));
  const bestBid = game.bids[0]?.price;
  const bestAsk = game.asks[0]?.price;
  const last = game.trades.at(-1)?.price;
  const f = (n: number) => fmtPrice(n, scale);

  const row = (side: Side, level: { price: number; qty: number }) => {
    const own = mine.get(`${side}:${level.price}`);
    const width = `${Math.round((100 * level.qty) / most)}%`;
    const myCell = own ? (
      <button
        type="button"
        className={`cell mine ${side} ${side === "sell" ? "right" : ""}`}
        disabled={readOnly}
        title="Cancel your order here"
        aria-label={`Cancel your ${side === "buy" ? "bid" : "ask"} of ${own.qty} at ${f(level.price)}`}
        onClick={() => props.onCancel(own.ids)}
      >
        <span>{own.qty}</span>
      </button>
    ) : (
      <div />
    );
    const bidCell = (
      <button
        type="button"
        className="cell right"
        disabled={readOnly}
        data-side="buy"
        data-price={level.price}
        aria-label={`Buy ${qty} at ${f(level.price)}`}
        onClick={() => props.onPlace("buy", level.price)}
      >
        {side === "buy" && (
          <>
            <i className="bar buy" style={{ width }} />
            <span>{level.qty}</span>
          </>
        )}
      </button>
    );
    const askCell = (
      <button
        type="button"
        className="cell"
        disabled={readOnly}
        data-side="sell"
        data-price={level.price}
        aria-label={`Sell ${qty} at ${f(level.price)}`}
        onClick={() => props.onPlace("sell", level.price)}
      >
        {side === "sell" && (
          <>
            <i className="bar sell" style={{ width }} />
            <span>{level.qty}</span>
          </>
        )}
      </button>
    );
    return (
      <div className="lrow" key={`${side}:${level.price}`}>
        {side === "buy" ? myCell : <div />}
        {bidCell}
        <div className={`price ${side}`}>{f(level.price)}</div>
        {askCell}
        {side === "sell" ? myCell : <div />}
      </div>
    );
  };

  return (
    <section className="ladder" aria-label="Order book">
      <div className="lrow lhead">
        <div>Mine</div>
        <div style={{ textAlign: "right" }}>Bids</div>
        <div style={{ textAlign: "center" }}>Price</div>
        <div>Asks</div>
        <div style={{ textAlign: "right" }}>Mine</div>
      </div>
      {asks.map((level) => row("sell", level))}
      <div className="spread num">
        {bestBid !== undefined && bestAsk !== undefined ? (
          <>
            <span>
              Spread{" "}
              <b>
                {scale === "log"
                  ? `${((bestAsk / bestBid - 1) * 100).toPrecision(2)}%`
                  : bestAsk - bestBid}
              </b>
            </span>
            <span>
              Mid{" "}
              <b>{f(scale === "log" ? Math.sqrt(bestBid * bestAsk) : (bestBid + bestAsk) / 2)}</b>
            </span>
          </>
        ) : (
          <span>
            {bestBid === undefined && bestAsk === undefined ? "No orders yet" : "One-sided market"}
          </span>
        )}
        <span>
          Last trade <b>{last === undefined ? "–" : f(last)}</b>
        </span>
      </div>
      {bids.map((level) => row("buy", level))}
      <p className="hint">
        {readOnly
          ? "Asks above, bids below. Bars show how many lots rest at each price."
          : "Click a Bids cell to bid at that price, an Asks cell to offer there. Clicking across the spread trades at once. Click a number under Mine to cancel it."}
      </p>
    </section>
  );
}

function Ticket({
  scale,
  qty,
  setQty,
  onPlace,
  onQuote,
  bookMid,
  live,
}: {
  scale: ScaleId;
  qty: number;
  setQty(q: number): void;
  onPlace(side: Side, price: number): void;
  /** Posts a bid and an ask together, after cancelling the open orders if `replace`. */
  onQuote(bid: number, ask: number, replace: boolean): void;
  /** The middle of the best bid and ask, when the book has both. */
  bookMid: number | null;
  live: LiveQuote;
}) {
  const [bid, setBid] = useState("");
  const [ask, setAsk] = useState("");
  const range = SPREAD_RANGE[scale];
  const [replace, setReplace] = useState(true);
  const { spread, setSpread } = live;
  const quote = live.preview;
  const typed = parsePrice(live.midText);
  // While the quote is live the mid field is a draft: Enter moves the quote to it.
  const draft = live.on && SCALES[scale].isValidPrice(typed) && typed !== live.mid ? typed : null;
  const valid = (text: string) => SCALES[scale].isValidPrice(parsePrice(text));
  const both = valid(bid) && valid(ask) && parsePrice(bid) < parsePrice(ask);
  const example = scale === "log" ? "e.g. 330 or 2.5m" : "1 to 99";
  return (
    <section className="card ticket" aria-label="Order ticket">
      <h3>New order</h3>
      <div>
        <label htmlFor="qty">
          <span className="row between">
            <span>Quantity</span>
            <b className="num" style={{ color: "var(--ink)", fontSize: 15 }}>
              {qty} {qty === 1 ? "lot" : "lots"}
            </b>
          </span>
        </label>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input
            id="qty"
            type="range"
            min={1}
            max={100}
            value={Math.min(qty, 100)}
            onChange={(e) => setQty(Number(e.target.value))}
          />
          <input
            type="number"
            aria-label="Quantity in lots"
            min={1}
            max={1000000}
            value={qty}
            style={{ width: 92 }}
            onChange={(e) =>
              setQty(Math.max(1, Math.min(1_000_000, Math.floor(Number(e.target.value)) || 1)))
            }
          />
        </div>
        <p className="small muted">No position limit.</p>
      </div>
      <div className="grid2">
        <div style={{ display: "grid", gap: 6 }}>
          <label>
            Bid
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder={example}
              value={bid}
              onChange={(e) => setBid(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn buy"
            disabled={!valid(bid)}
            onClick={() => onPlace("buy", parsePrice(bid))}
          >
            Post bid
          </button>
        </div>
        <div style={{ display: "grid", gap: 6 }}>
          <label>
            Ask
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder={example}
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn sell"
            disabled={!valid(ask)}
            onClick={() => onPlace("sell", parsePrice(ask))}
          >
            Post ask
          </button>
        </div>
      </div>
      <button
        type="button"
        className="btn"
        disabled={!both}
        onClick={() => {
          onPlace("buy", parsePrice(bid));
          onPlace("sell", parsePrice(ask));
        }}
      >
        Post both
      </button>

      <div className="quote">
        <h3>Quote around a mid</h3>
        <label htmlFor="quote-mid">Mid price</label>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input
            id="quote-mid"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder={example}
            value={live.midText}
            onChange={(e) => live.setMidText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") live.commitMid();
            }}
          />
          <button
            type="button"
            className="btn small"
            aria-label="Mid down one price step"
            disabled={!quote}
            onClick={() => live.nudge(-1, 0)}
          >
            −
          </button>
          <button
            type="button"
            className="btn small"
            aria-label="Mid up one price step"
            disabled={!quote}
            onClick={() => live.nudge(1, 0)}
          >
            +
          </button>
          <button
            type="button"
            className="btn small"
            disabled={bookMid === null}
            title="Use the middle of the best bid and ask"
            onClick={() => bookMid !== null && live.setMid(bookMid)}
          >
            Book mid
          </button>
        </div>
        {draft !== null && (
          <button type="button" className="btn small" onClick={live.commitMid}>
            Move the quote to {fmtPrice(draft, scale)} (Enter)
          </button>
        )}
        <label htmlFor="quote-spread">
          <span className="row between">
            <span>Spread</span>
            <b className="num" style={{ color: "var(--ink)", fontSize: 15 }}>
              {spread}
              {scale === "log" ? "%" : spread === 1 ? " point" : " points"}
            </b>
          </span>
        </label>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input
            id="quote-spread"
            type="range"
            min={range.min}
            max={range.max}
            value={spread}
            onChange={(e) => setSpread(Number(e.target.value))}
          />
          <input
            type="number"
            aria-label={scale === "log" ? "Spread in percent" : "Spread in points"}
            min={range.min}
            max={range.max}
            value={spread}
            style={{ width: 92 }}
            onChange={(e) =>
              setSpread(
                Math.max(
                  range.min,
                  Math.min(range.max, Math.round(Number(e.target.value)) || range.min),
                ),
              )
            }
          />
        </div>
        <p className="small num" data-testid="quote-preview">
          {quote ? (
            <>
              Bid <b className="buy">{fmtPrice(quote.bid, scale)}</b> · Ask{" "}
              <b className="sell">{fmtPrice(quote.ask, scale)}</b> · {qty}{" "}
              {qty === 1 ? "lot" : "lots"} each
            </>
          ) : (
            <span className="muted">
              {scale === "log"
                ? "The ask is the spread above the bid, with the mid between them."
                : "Half the spread each side of the mid, kept between 1 and 99."}
            </span>
          )}
        </p>
        {live.on ? (
          <>
            <div className="live" role="status" data-testid="live-status">
              <SideLine label="Bid" side={live.sides.buy} scale={scale} />
              <SideLine label="Ask" side={live.sides.sell} scale={scale} />
            </div>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <button type="button" className="btn danger" onClick={live.stop}>
                Stop live quote
              </button>
              {(live.sides.buy.state.phase === "off" || live.sides.sell.state.phase === "off") && (
                <button type="button" className="btn primary" onClick={live.rearm}>
                  Re-arm
                </button>
              )}
            </div>
            <p className="small muted">
              Keys: ↑ ↓ move the mid one price step, ← → tighten and widen the spread, Shift for ten
              steps, R re-arms, Esc stops and pulls the quote.
            </p>
          </>
        ) : (
          <>
            {live.note && (
              <p className="small" role="status">
                {live.note}
              </p>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
              />
              Cancel my open orders here first
            </label>
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <button
                type="button"
                className="btn primary"
                disabled={!quote}
                onClick={() => quote && onQuote(quote.bid, quote.ask, replace)}
              >
                Post quote
              </button>
              <button
                type="button"
                className="btn"
                disabled={!quote}
                title="Keep a bid and an ask on this mid and spread until you stop it"
                onClick={live.start}
              >
                Go live
              </button>
            </div>
          </>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={live.afterFill === "pause"}
            onChange={(e) => live.setAfterFill(e.target.checked ? "pause" : "keep")}
          />
          After a fill, keep that side of the live quote off until I re-arm it
        </label>
      </div>
    </section>
  );
}

/** One side of the live quote in words: working, held back, or off and why. */
function SideLine({ label, side, scale }: { label: string; side: LiveSide; scale: ScaleId }) {
  const { state, wanted, heldBy } = side;
  const f = (n: number) => fmtPrice(n, scale);
  const text =
    state.phase === "off"
      ? state.why === "filled"
        ? "off after a fill"
        : state.why === "hand"
          ? "off, you cancelled it"
          : "off, the order was not accepted"
      : state.phase === "working"
        ? `${f(state.price)} working${state.left < state.size ? `, ${state.left} of ${state.size} left` : ""}`
        : state.phase === "pending"
          ? `${f(state.price)} sending`
          : wanted === null
            ? "no quote, the mid is not a price"
            : heldBy !== null
              ? `held, ${f(wanted)} would trade with the ${label === "Bid" ? "ask" : "bid"} at ${f(heldBy)}`
              : state.notBefore > 0
                ? `${f(wanted)} filled, back in a moment`
                : `${f(wanted)} sending`;
  return (
    <p className="small num">
      <b className={label === "Bid" ? "buy" : "sell"}>{label}</b> {text}
    </p>
  );
}

function OpenOrders({
  game,
  scale,
  send,
  liveIds,
}: {
  game: Game;
  scale: ScaleId;
  send: Send;
  /** Orders the live quote is working. */
  liveIds: number[];
}) {
  const orders = game.own.orders;
  return (
    <section className="card" aria-label="Open orders">
      <div className="row between">
        <h3>Open orders</h3>
        <button
          type="button"
          className="btn small danger"
          disabled={orders.length === 0}
          // Only the orders listed here: on a multiple-choice question that is one option's.
          onClick={() => {
            for (const order of orders) send({ type: "cancel", orderId: order.id });
          }}
        >
          Cancel all
        </button>
      </div>
      {orders.length === 0 ? (
        <p className="muted small">You have no orders in the book.</p>
      ) : (
        <table>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td className={o.side} style={{ fontWeight: 700 }}>
                  {o.side === "buy" ? "Bid" : "Ask"}
                </td>
                <td className="num">
                  {o.qty} at <b>{fmtPrice(o.price, scale)}</b>
                  {liveIds.includes(o.id) && <span className="tag live">live</span>}
                </td>
                <td className="small muted">
                  {o.ahead === 0 ? "first in line" : `${o.ahead} ahead`}
                </td>
                <td className="r">
                  <button
                    type="button"
                    className="x"
                    aria-label={`Cancel ${o.side === "buy" ? "bid" : "ask"} of ${o.qty} at ${fmtPrice(o.price, scale)}`}
                    onClick={() => send({ type: "cancel", orderId: o.id })}
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                      <path
                        d="M3 3l8 8M11 3l-8 8"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Tape({ session, scale }: { session: Session; scale: ScaleId }) {
  const name = (seat: number) =>
    seat === session.table?.seat ? "You" : (session.seats[seat]?.name ?? "?");
  const trades = session.game.trades.slice(-10).reverse();
  return (
    <section className="card" aria-label="Trades">
      <h3>Trades</h3>
      {trades.length === 0 ? (
        <p className="muted small">No trades yet on this question.</p>
      ) : (
        <table>
          <tbody>
            {[...trades.entries()].map(([i, t]) => (
              <tr
                key={`${session.game.trades.length - i}`}
                className={
                  t.buyer === session.table?.seat || t.seller === session.table?.seat ? "me" : ""
                }
              >
                <td>
                  {name(t.buyer)} bought {t.qty} from {name(t.seller)}
                </td>
                <td className="r">
                  <b>{fmtPrice(t.price, scale)}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Standings({ session }: { session: Session }) {
  // The match totals as of the last settlement; they stay up while the next question trades.
  const totals =
    session.game.settled?.totals ??
    session.game.rounds.at(-1)?.settled.totals ??
    session.seats.map(() => 0);
  const order = session.seats.map((_, i) => i).sort((a, b) => (totals[a] ?? 0) - (totals[b] ?? 0));
  return (
    <section className="card" aria-label="Players">
      <h3>Players</h3>
      <table>
        <thead>
          <tr>
            <th>Player</th>
            <th className="r">Rating</th>
            <th className="r">Avg place</th>
          </tr>
        </thead>
        <tbody>
          {order.map((i) => (
            <tr
              key={i}
              className={i === session.table?.seat ? "me" : ""}
              style={session.seats[i]?.left ? { opacity: 0.5 } : undefined}
            >
              <td>
                {i === session.table?.seat ? "You" : session.seats[i]?.name}
                {session.seats[i]?.left ? " (left)" : ""}
              </td>
              <td className="r">{session.seats[i]?.rating}</td>
              <td className="r">{fmtPlace(totals[i] ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Settlement({ session, send, now }: { session: Session; send: Send; now: number }) {
  const { game, table } = session;
  const settled = game.settled!;
  const question =
    game.rounds.find((r) => r.question.index === settled.index)?.question ?? game.question!;
  const [ready, setReady] = useState(false);
  const mine = table?.seat != null ? settled.results[table.seat] : undefined;
  const wait =
    settled.nextAt === null
      ? null
      : Math.max(0, Math.ceil((settled.nextAt - (now + game.clockOffset)) / 1000));
  return (
    <section className="card strong" aria-label="Settlement">
      <div>
        <p className="muted small">The answer</p>
        <p className="answer num" data-testid="answer">
          {answerText(question, settled.answer)}
        </p>
        <p className="small muted">
          {question.options
            ? "its contract settles at 100, the others at 0"
            : question.scale === "log"
              ? question.unit
              : `settles at ${settled.answer}`}
          {settled.note ? ` · ${settled.note}` : ""}
        </p>
      </div>
      {mine && (
        <table>
          <tbody>
            <tr>
              <td>Realized while trading</td>
              <td className={`r ${pointsClass(mine.realized)}`}>{fmtPoints(mine.realized)}</td>
            </tr>
            <tr>
              <td>
                Inventory marked to the answer
                <span className="muted small">
                  {" "}
                  (
                  {mine.legs
                    ? mine.legs
                        .map((leg, i) =>
                          leg.position === 0
                            ? null
                            : `${LETTERS[i]} ${leg.position > 0 ? "+" : "−"}${Math.abs(leg.position)}`,
                        )
                        .filter(Boolean)
                        .join(", ") || "flat"
                    : mine.position === 0
                      ? "flat"
                      : `${mine.position > 0 ? "+" : "−"}${Math.abs(mine.position)} lots`}
                  )
                </span>
              </td>
              <td className={`r ${pointsClass(mine.settlement)}`}>{fmtPoints(mine.settlement)}</td>
            </tr>
            <tr>
              <td>
                <b>This question</b>
              </td>
              <td className={`r ${pointsClass(mine.total)}`}>
                <b>{fmtPoints(mine.total)}</b>
              </td>
            </tr>
            <tr>
              <td>Your place on it</td>
              <td className="r">
                <b>
                  {fmtPlace(places(settled.results.map((r) => r.total))[table!.seat!] ?? 0)} of{" "}
                  {settled.results.length}
                </b>
              </td>
            </tr>
          </tbody>
        </table>
      )}
      {!game.end && settled.nextAt !== null && (
        <div className="row between">
          <span className="muted small">Next question in {wait} s</span>
          {mine && (
            <button
              type="button"
              className="btn primary"
              disabled={ready}
              onClick={() => {
                setReady(true);
                send({ type: "ready" });
              }}
            >
              {ready ? "Waiting for the others" : "Next question"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Review({ rounds, seat }: { rounds: Round[]; seat: number }) {
  const lots = { great: 0, good: 0, inaccuracy: 0, blunder: 0 };
  for (const r of rounds) {
    for (const t of r.myTrades) lots[grade(perLot(t, seat, r))] += t.qty;
  }
  const all = lots.great + lots.good + lots.inaccuracy + lots.blunder;
  return (
    <>
      <p className="small">
        {all === 0 ? (
          "You made no trades."
        ) : (
          <>
            Accuracy <b>{Math.round((100 * (lots.great + lots.good)) / all)}%</b> of {all} lots:{" "}
            {(Object.keys(lots) as (keyof typeof lots)[])
              .filter((k) => lots[k] > 0)
              .map((k) => (
                <span key={k} className={`tag ${k}`} style={{ marginRight: 4 }}>
                  {lots[k]} {k}
                </span>
              ))}
          </>
        )}
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Question</th>
              <th className="r">Answer</th>
              <th className="r">Realized</th>
              <th className="r">Settled</th>
              <th className="r">Total</th>
            </tr>
          </thead>
          <tbody>
            {rounds.map((r) => {
              const mine = r.settled.results[seat];
              return (
                <tr key={r.question.index}>
                  <td>{r.question.text}</td>
                  <td className="r">{answerText(r.question, r.settled.answer)}</td>
                  <td className={`r ${pointsClass(mine?.realized ?? 0)}`}>
                    {fmtPoints(mine?.realized ?? 0)}
                  </td>
                  <td className={`r ${pointsClass(mine?.settlement ?? 0)}`}>
                    {fmtPoints(mine?.settlement ?? 0)}
                  </td>
                  <td className={`r ${pointsClass(mine?.total ?? 0)}`}>
                    {fmtPoints(mine?.total ?? 0)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Result({ session, send }: { session: Session; send: Send }) {
  const { game, table } = session;
  const end = game.end!;
  const seat = table?.seat ?? null;
  const place = seat === null ? 0 : end.standings.indexOf(seat) + 1;
  const winner = end.standings[0]!;
  return (
    <section className="card strong" aria-label="Match result">
      <p className="result" data-testid="result">
        {seat === null
          ? `${session.seats[winner]?.name} won`
          : place === 1
            ? "You won"
            : `${ordinal(place)} of ${end.standings.length}`}
      </p>
      {seat !== null && (
        <p className="muted">
          Average place <b>{fmtPlace(end.totals[seat]!)}</b>
          {table?.rated ? (
            game.rated ? (
              <>
                {" "}
                · rating <b data-testid="rating-after">{game.rated.after}</b>{" "}
                <span className={pointsClass(game.rated.after - game.rated.before)}>
                  ({fmtPoints(game.rated.after - game.rated.before)})
                </span>
              </>
            ) : (
              " · rating updating"
            )
          ) : (
            " · unrated"
          )}
        </p>
      )}
      {seat !== null && <Review rounds={game.rounds} seat={seat} />}
      <button type="button" className="btn primary" onClick={() => send({ type: "leave" })}>
        Back to the lobby
      </button>
    </section>
  );
}

export function Trading({ session, send }: { session: Session; send: Send }) {
  const { game, table } = session;
  if (!table || !game.question) {
    return (
      <div className="page">
        <p className="muted">Opening the market…</p>
      </div>
    );
  }
  return <Pit session={session} send={send} table={table} question={game.question} />;
}

function Pit({
  session,
  send,
  table,
  question,
}: {
  session: Session;
  send: Send;
  table: NonNullable<Session["table"]>;
  question: NonNullable<Game["question"]>;
}) {
  const { game } = session;
  const now = useNow(200);
  const [qty, setQty] = useState(1);
  // Which option's book is on screen, for a multiple-choice question; back to A on each one.
  const [picked, setPicked] = useState({ index: -1, contract: 0 });
  const scale = question.scale;
  const spectator = table.seat === null;
  const left = Math.max(0, question.closesAt - (now + game.clockOffset));
  const trading = !game.settled && left > 0;
  const options = question.options;
  // The connection dropped and is being retried: nothing can be sent until it is back.
  const offline = session.status === "reconnecting";
  const contract = options && picked.index === question.index ? picked.contract : 0;
  const owns = options ? options.map((_, i) => game.owns[i] ?? FLAT) : [game.own];
  const realized = owns.reduce((sum, own) => sum + own.realized, 0);
  // The parts below draw one book: for multiple choice, the picked option's.
  const view: Game = options
    ? {
        ...game,
        bids: game.books[contract]?.bids ?? [],
        asks: game.books[contract]?.asks ?? [],
        own: owns[contract] ?? FLAT,
        trades: game.trades.filter((t) => (t.contract ?? 0) === contract),
      }
    : game;
  const place = (side: Side, price: number, lots = qty) =>
    send({ type: "place", side, price, qty: lots, ...(options ? { contract } : {}) });
  const f = (n: number) => fmtPrice(n, scale);
  const [topBid, topAsk] = [view.bids[0]?.price, view.asks[0]?.price];
  const bookMid =
    topBid === undefined || topAsk === undefined
      ? null
      : scale === "log"
        ? Math.sqrt(topBid * topAsk)
        : (topBid + topAsk) / 2;
  const live = useLiveQuote({
    scale,
    question: question.index,
    contract,
    active: !spectator && trading,
    connected: !offline,
    seat: table.seat,
    qty,
    owns,
    bids: view.bids,
    asks: view.asks,
    trades: view.trades,
    place,
    cancel: (orderId) => send({ type: "cancel", orderId }),
  });

  return (
    <div className="page">
      <section
        className="card strong"
        style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 28px" }}
      >
        <div style={{ flex: "1 1 380px" }}>
          <p className="small muted">
            Question {question.index + 1} of {question.total}
            {" · "}
            {trading ? "trading open" : game.settled ? "settled" : "closing"}
          </p>
          <p className="qtext" data-testid="question">
            {question.text}
          </p>
          <p className="small muted">
            {options
              ? "one market per option, priced 1 to 99 as the chance it is right. The right option settles at 100, the others at 0."
              : scale === "log"
                ? question.unit.startsWith("(")
                  ? question.unit
                  : `in ${question.unit}`
                : "price = chance of yes, 1 to 99; settles at 100 for yes, 0 for no"}
          </p>
        </div>
        <div className="row" style={{ gap: "8px 26px", alignItems: "flex-end" }}>
          {spectator ? (
            <div className="stat">
              <p className="small muted">Join with code</p>
              <p className="big code">{table.code}</p>
            </div>
          ) : (
            <>
              <div className="stat">
                <p className="small muted">Position{options ? ` in ${LETTERS[contract]}` : ""}</p>
                <p
                  className={`big num ${view.own.position > 0 ? "buy" : view.own.position < 0 ? "sell" : ""}`}
                  data-testid="position"
                >
                  {view.own.position === 0
                    ? "flat"
                    : `${view.own.position > 0 ? "+" : "−"}${Math.abs(view.own.position)}`}
                </p>
              </div>
              <div className="stat">
                <p className="small muted">Avg cost</p>
                <p className="big num">{view.own.avgCost === null ? "–" : f(view.own.avgCost)}</p>
              </div>
              <div className="stat">
                <p className="small muted">Realized P&amp;L</p>
                <p className={`big num ${pointsClass(realized)}`} data-testid="realized">
                  {fmtPoints(realized)}
                </p>
              </div>
            </>
          )}
          <div className="stat">
            <p className="small muted">Time left</p>
            <p
              className={`big num clock ${trading && left < 10_000 ? "low" : ""}`}
              data-testid="clock"
            >
              {game.settled
                ? "0:00"
                : `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}`}
            </p>
          </div>
        </div>
      </section>

      {offline && (
        <p className="banner" role="status" data-testid="reconnecting">
          Connection lost. Reconnecting… The clock is still running, and orders are not sent until
          you are back.
        </p>
      )}
      {options && !game.end && (
        <div className="options" role="tablist" aria-label="Options">
          {options.map((option, i) => {
            const own = owns[i] ?? FLAT;
            const book = game.books[i];
            return (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: an option is its index
                key={i}
                type="button"
                role="tab"
                className="option"
                aria-selected={i === contract}
                data-testid={`option-${i}`}
                onClick={() => {
                  // A live quote belongs to the option it was started on.
                  if (i !== contract) live.stop();
                  setPicked({ index: question.index, contract: i });
                }}
              >
                <span className="letter">{LETTERS[i]}</span>
                <span className="otext">{option}</span>
                <span className="small muted num">
                  {book?.bids[0] ? book.bids[0].price : "–"} /{" "}
                  {book?.asks[0] ? book.asks[0].price : "–"}
                  {own.position !== 0 && (
                    <b className={own.position > 0 ? "buy" : "sell"}>
                      {" "}
                      · {own.position > 0 ? "+" : "−"}
                      {Math.abs(own.position)}
                    </b>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="cols">
        <div className="main">
          {game.end ? (
            <Result session={session} send={send} />
          ) : (
            <Ladder
              game={view}
              scale={scale}
              qty={qty}
              readOnly={spectator || !trading || offline}
              onPlace={place}
              onCancel={(ids) => {
                for (const orderId of ids) send({ type: "cancel", orderId });
              }}
            />
          )}
          {!game.end && <Tape session={{ ...session, game: view }} scale={scale} />}
        </div>
        <div className="side">
          {game.settled ? (
            <Settlement key={game.settled.index} session={session} send={send} now={now} />
          ) : (
            !spectator &&
            !offline && (
              <Ticket
                // A fresh ticket per kind of market: a spread in percent means nothing in points.
                key={scale}
                scale={scale}
                qty={qty}
                setQty={setQty}
                onPlace={place}
                bookMid={bookMid}
                live={live}
                onQuote={(bid, ask, replace) => {
                  if (replace) {
                    for (const order of view.own.orders)
                      send({ type: "cancel", orderId: order.id });
                  }
                  place("buy", bid);
                  place("sell", ask);
                }}
              />
            )
          )}
          {!spectator && !game.settled && (
            <OpenOrders game={view} scale={scale} send={send} liveIds={live.ids} />
          )}
          <Standings session={session} />
          {!game.end && (
            <button type="button" className="btn small" onClick={() => send({ type: "leave" })}>
              {spectator
                ? "Stop watching"
                : table.rated
                  ? "Leave match (counts as a loss)"
                  : "Leave match"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
