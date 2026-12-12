import { useEffect, useState } from "react";
import type { Ladder } from "../../../league/src/tournament.ts";
import { fmtPlace, fmtPoints, ordinal, pointsClass } from "../format.ts";
import type { Send, Session } from "../state.ts";
import { BOT_LOOK, BOTS, go } from "../ui.tsx";

export function Leaderboard({ session, send }: { session: Session; send: Send }) {
  const [league, setLeague] = useState<Ladder | null>(null);
  useEffect(() => {
    send({ type: "get_leaderboard" });
    fetch("league/ladder.json")
      .then((r) => (r.ok ? r.json() : null))
      .then(setLeague)
      .catch(() => setLeague(null));
  }, [send]);
  const rows = session.leaderboard ?? [];
  return (
    <div className="page">
      <h1>Leaderboard</h1>
      <div className="cols">
        <section className="card main">
          <h2>Players</h2>
          {session.status === "offline" ? (
            <p className="muted">Ratings need the game server. Practice mode is unrated.</p>
          ) : rows.length === 0 ? (
            <p className="muted">No rated matches yet.</p>
          ) : (
            <table data-testid="leaderboard">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Player</th>
                  <th className="r">Rating</th>
                  <th className="r">±</th>
                  <th className="r">Matches</th>
                  <th className="r">Wins</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p, i) => (
                  <tr key={p.id} className={p.id === session.profile?.id ? "me" : ""}>
                    <td>{i + 1}</td>
                    <td>{p.name}</td>
                    <td className="r">{p.rating}</td>
                    <td className="r muted">{2 * p.deviation}</td>
                    <td className="r">{p.games}</td>
                    <td className="r">{p.wins}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="small muted">
            Glicko-2 ratings from 800. ± is twice the rating deviation, the range the rating is
            trusted to.
          </p>
        </section>
        <div className="side">
          <section className="card">
            <h2>Table bots</h2>
            <table>
              <tbody>
                {[...BOTS].reverse().map((b) => (
                  <tr key={b.id}>
                    <td>
                      <b>{b.name}</b> <span className="muted small">{BOT_LOOK[b.id]?.title}</span>
                    </td>
                    <td className="r">{b.rating}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small muted">
              Fixed ratings, fitted from 3,000 simulated four-seat tables.
            </p>
          </section>
          <section className="card">
            <h2>Algo league</h2>
            {league ? (
              <table data-testid="league">
                <thead>
                  <tr>
                    <th>Bot</th>
                    <th className="r">Rating</th>
                    <th className="r">95% range</th>
                  </tr>
                </thead>
                <tbody>
                  {league.rows.map((r) => (
                    <tr key={r.id} className={r.benchmark ? "" : "me"}>
                      <td>
                        {r.name}
                        {r.benchmark ? <span className="muted small"> benchmark</span> : ""}
                      </td>
                      <td className="r">{r.rating}</td>
                      <td className="r muted">
                        {r.low === r.high ? "fixed" : `${r.low}–${r.high}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted small">No ladder has been published with this build.</p>
            )}
            <p className="small muted">
              Coded bots only, on private signals.{" "}
              {league
                ? `${league.tables.toLocaleString("en-US")} simulated tables, seed ${league.seed}. `
                : ""}
              <a href="#algo">Write a bot</a>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

export function History({ session, send }: { session: Session; send: Send }) {
  useEffect(() => send({ type: "get_history" }), [send]);
  const matches = session.history ?? [];
  return (
    <div className="page">
      <h1>Your matches</h1>
      {matches.length === 0 ? (
        <p className="muted">
          Finished matches show up here{session.status === "offline" ? " for this visit" : ""}.
        </p>
      ) : (
        <div className="scroll">
          <table data-testid="history">
            <thead>
              <tr>
                <th>Result</th>
                <th>Table</th>
                <th className="r">Avg place</th>
                <th className="r">Rating</th>
                <th className="r">When</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {matches.map((m) => {
                const place = m.standings.indexOf(m.seat) + 1;
                const delta =
                  m.ratingAfter !== null && m.ratingBefore !== null
                    ? m.ratingAfter - m.ratingBefore
                    : null;
                return (
                  <tr key={m.id}>
                    <td>
                      <b className={place === 1 ? "pos" : ""}>
                        {place === 1 ? "Won" : `${ordinal(place)} of ${m.seats.length}`}
                      </b>
                    </td>
                    <td>
                      {m.seats
                        .filter((_, i) => i !== m.seat)
                        .map((s) => s.name)
                        .join(", ")}
                    </td>
                    <td className="r">{fmtPlace(m.totals[m.seat] ?? 0)}</td>
                    <td className={`r ${delta === null ? "muted" : pointsClass(delta)}`}>
                      {delta === null ? "unrated" : `${m.ratingAfter} (${fmtPoints(delta)})`}
                    </td>
                    <td className="r muted">
                      {new Date(m.endedAt).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                      })}
                    </td>
                    <td className="r">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          send({ type: "get_replay", match: m.id });
                          go("replay");
                        }}
                      >
                        Replay
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Rules() {
  return (
    <div className="page rules">
      <h1>How a match works</h1>
      <ol>
        <li>
          <b>Five questions, one order book each.</b> A question trades for 45, 60 or 90 seconds,
          then settles at its true answer.
        </li>
        <li>
          <b>Every order is a limit order.</b> A bid says the most you will pay, an ask the least
          you will take, for a number of lots. An order that crosses the book trades at once at the
          resting order's price, and what is left rests in the book. Best price trades first, then
          the oldest order at that price.
        </li>
        <li>
          <b>Trade on the ladder.</b> Click a Bids cell to bid at that price, an Asks cell to offer
          there, for the quantity on the ticket. Clicking across the spread trades immediately.
          Click a number under Mine, or the × beside an open order, to cancel it.
        </li>
        <li>
          <b>Or quote around a mid.</b> Give a mid price and set the spread with the slider. The
          ticket posts a bid and an ask either side of it, and by default pulls your earlier orders
          first, so moving the mid moves your quote. On a number market the spread is how far the
          ask is above the bid, in percent. On a multiple-choice option it is in points.
        </li>
        <li>
          <b>Or keep the quote live.</b> Go live and the bid and ask follow the mid and the spread
          with no Post button. Move the slider, press + and −, or use the keys (↑ ↓ move the mid one
          price step, ← → tighten and widen the spread, Shift for ten steps). A typed mid moves the
          quote when you press Enter. Esc stops the quote and pulls its orders. A live quote never
          takes. A bid that would trade at once with a resting ask is held back until it would not,
          and the same for an ask. Cancel one of its orders by hand and that side stays off until
          you re-arm it (R). After a fill a side quotes again a second later, or, if you tick the
          box, stays off until you re-arm it. Moving an order puts it at the back of the queue at
          its new price, and the quote moves at most four times a second.
        </li>
        <li>
          <b>No position limit.</b> Buy or sell as much as others will trade with you.
        </li>
        <li>
          <b>Prices sit on a grid</b> of three significant figures, such as 330, 331, … 999, 1000,
          1010. A bid off the grid rounds down, an ask up.
        </li>
        <li>
          <b>A lot settles at the answer.</b> A lot bought at price p makes (answer − p) and the
          seller makes the opposite. On a multiple-choice question every option has its own book,
          and the right option settles at 100 and the others at 0, so a price is the chance you give
          that option.
        </li>
        <li>
          <b>While trading you see realized P&amp;L only.</b> Closing trades bank points against
          your average cost. Whatever you still hold when the clock stops is marked to the answer,
          and nothing is marked before that.
        </li>
        <li>
          <b>Each question gives you a place</b> by what you made on it, 1st for the most. Equal
          amounts share the place. The lowest average place after the last question wins. On equal
          averages the player who won more questions goes first, and if that is equal too, they
          share the place. Leaving a match ranks you after everyone who stayed.
        </li>
      </ol>
      <h2>Ratings</h2>
      <p>
        Glicko-2, starting at 800. A match counts as a result against every other seat at the table,
        each weighted so that one match carries one game's worth of evidence. Bots have fixed
        ratings. Private tables are unrated.
      </p>
      <p>
        Quick match seats you at a rated table of four with players near your rating. It looks
        within 100 points at first and 50 more every 5 seconds, up to 400. A group that is not full
        starts after 5 seconds, and after 15 seconds you are seated with bots. As a guest your
        rating lives in this browser. <a href="#account">Make an account</a> to keep it and reach it
        from another device.
      </p>
    </div>
  );
}
