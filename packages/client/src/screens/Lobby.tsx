import { useState } from "react";
import { CATEGORIES, type CategoryId, SECONDS_OPTIONS } from "../../../protocol/src/index.ts";
import type { Send, Session } from "../state.ts";
import { BOT_LOOK, BOTS, useNow } from "../ui.tsx";

/** Time controls offered; `?seconds=N` in the address adds one, for the browser tests. */
function secondsOptions(): number[] {
  const extra = Number(new URLSearchParams(location.search).get("seconds"));
  return extra > 0 ? [extra, ...SECONDS_OPTIONS] : [...SECONDS_OPTIONS];
}

export function Lobby({ session, send }: { session: Session; send: Send }) {
  const options = secondsOptions();
  const [seconds, setSeconds] = useState(
    options.length > SECONDS_OPTIONS.length ? options[0]! : 60,
  );
  const [picked, setPicked] = useState<string[]>(["arno", "tess", "sami"]);
  const [category, setCategory] = useState<CategoryId>("mixed");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const online = session.status === "online";
  const now = useNow(session.queue ? 500 : 60_000);

  const toggle = (id: string) =>
    setPicked((now) =>
      now.includes(id) ? now.filter((b) => b !== id) : now.length < 5 ? [...now, id] : now,
    );

  return (
    <div className="page">
      <section style={{ display: "grid", gap: 10, maxWidth: "70ch" }}>
        <h1>Trade what you think you know</h1>
        <p style={{ fontSize: 17 }}>
          Every question opens an order book, one per option on multiple choice. Post bids and asks
          or trade against anyone else's until the clock runs out. Then the answer comes out and
          whatever you still hold settles at it. A match is five questions, and the best average
          place wins.
        </p>
        {session.status === "offline" && (
          <p className="banner" data-testid="offline-banner">
            <b>Practice mode.</b>{" "}
            {import.meta.env.VITE_OFFLINE === "1" ? (
              <>
                Tables run in this page against the bots, and nothing is rated. To play other
                people,{" "}
                <a href="https://github.com/salim-assellalou/fermi-exchange">run a server</a>.
              </>
            ) : (
              "No game server is reachable, so tables run in this page against bots and nothing is rated."
            )}
          </p>
        )}
        {session.status === "reconnecting" && (
          <p className="banner">Connection lost. Reconnecting…</p>
        )}
      </section>

      <section className="card">
        <div className="row between">
          <h2>Play the bots</h2>
          <fieldset className="row">
            <legend className="sr">Seconds per question</legend>
            {options.map((s) => (
              <button
                key={s}
                type="button"
                className="btn small"
                aria-pressed={s === seconds}
                onClick={() => setSeconds(s)}
              >
                {s} s
              </button>
            ))}
          </fieldset>
        </div>
        {/* Practice mode with only the hand-written questions has no categories to offer. */}
        {(session.status !== "offline" || session.fullBank) && (
          <fieldset className="row" style={{ marginBottom: 12 }}>
            <legend className="sr">Category</legend>
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className="btn small"
                aria-pressed={c.id === category}
                onClick={() => setCategory(c.id)}
              >
                {c.name}
              </button>
            ))}
          </fieldset>
        )}
        <div className="bots">
          {BOTS.map((bot) => (
            <button
              key={bot.id}
              type="button"
              className="bot"
              aria-pressed={picked.includes(bot.id)}
              onClick={() => toggle(bot.id)}
            >
              <span
                className="dot"
                style={{ background: BOT_LOOK[bot.id]?.colour }}
                aria-hidden="true"
              >
                {bot.name[0]}
              </span>
              <span>
                <b>{bot.name}</b> <span className="muted num">{bot.rating}</span>
              </span>
              <span className="small muted">{BOT_LOOK[bot.id]?.blurb}</span>
            </button>
          ))}
        </div>
        <div className="row">
          <button
            type="button"
            className="btn buy"
            disabled={picked.length === 0}
            data-testid="open-market"
            onClick={() => {
              send({ type: "create_table", seconds, bots: picked, category, start: true });
            }}
          >
            Open the market
          </button>
          <span className="muted small">
            You and {picked.length} bot{picked.length === 1 ? "" : "s"} · {seconds} s a question ·{" "}
            {online ? "rated" : "unrated"}
          </span>
        </div>
      </section>

      {online && (
        <section className="card strong" aria-label="Quick match">
          <div className="row between">
            <div>
              <h2>Quick match</h2>
              <p className="small muted">
                A rated table of four with players near your rating. The search widens as you wait;
                after 15 s the empty seats go to bots.
              </p>
            </div>
            {session.queue ? (
              <div className="row">
                <span className="num" data-testid="queue-wait">
                  Looking… {Math.max(0, Math.floor((now - session.queue.since) / 1000))} s
                </span>
                <button type="button" className="btn" onClick={() => send({ type: "leave_queue" })}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn primary"
                data-testid="quick-match"
                onClick={() => send({ type: "queue", seconds })}
              >
                Find a match · {seconds} s
              </button>
            )}
          </div>
        </section>
      )}

      {online && (
        <section className="cols">
          <div className="card main">
            <h2>Play people</h2>
            <div className="row">
              <button
                type="button"
                className="btn"
                data-testid="open-table"
                onClick={() => send({ type: "create_table", seconds, bots: [], category })}
              >
                Open a table
              </button>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  send({
                    type: "create_table",
                    seconds,
                    bots: [],
                    category,
                    private: true,
                    maxSeats: 30,
                  })
                }
              >
                Open a private table
              </button>
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.trim()) send({ type: "join", table: code.trim() });
              }}
            >
              <label style={{ flex: "1 1 160px" }}>
                Join with a code
                <input
                  type="text"
                  value={code}
                  maxLength={8}
                  placeholder="ABCD"
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <button type="submit" className="btn" style={{ alignSelf: "end" }}>
                Join
              </button>
            </form>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) send({ type: "rename", name });
                setName("");
              }}
            >
              <label style={{ flex: "1 1 160px" }}>
                Your name ({session.profile?.name})
                <input
                  type="text"
                  value={name}
                  maxLength={20}
                  placeholder="Change your name"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <button type="submit" className="btn" style={{ alignSelf: "end" }}>
                Save
              </button>
            </form>
          </div>
          <div className="card side">
            <h3>Open tables</h3>
            {session.lobby.length === 0 ? (
              <p className="muted small">No open tables right now.</p>
            ) : (
              <table data-testid="open-tables">
                <tbody>
                  {session.lobby.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <b>{t.host}</b>
                        <span className="muted small">
                          {" "}
                          · {t.seats}/{t.maxSeats} · {t.seconds} s
                        </span>
                      </td>
                      <td className="r">
                        <button
                          type="button"
                          className="btn small buy"
                          onClick={() => send({ type: "join", table: t.id })}
                        >
                          Sit down
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

export function TableLobby({ session, send }: { session: Session; send: Send }) {
  const table = session.table!;
  const [bot, setBot] = useState("tess");
  const link = `${location.origin}${location.pathname}#join-${table.code}`;
  return (
    <div className="page">
      <section className="card strong" style={{ maxWidth: 720 }}>
        <p className="small muted">
          {table.seconds} s a question · {table.rated ? "rated" : "unrated"}
        </p>
        <h1>Waiting for players</h1>
        {session.status !== "offline" && (
          <div>
            <p className="small muted">Others join with this code, or at {link}</p>
            <p className="code" data-testid="table-code">
              {table.code}
            </p>
          </div>
        )}
        <table>
          <tbody>
            {[...session.seats.entries()].map(([i, s]) => (
              <tr key={i} className={i === table.seat ? "me" : ""}>
                <td>
                  {s.name}
                  {s.kind === "bot" ? " (bot)" : ""}
                </td>
                <td className="r">{s.rating}</td>
              </tr>
            ))}
            {session.seats.length === 0 && (
              <tr>
                <td className="muted">Nobody has sat down yet.</td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="small muted">
          {session.seats.length} of {table.maxSeats} seats taken.
        </p>
        {table.isHost && (
          <div className="row">
            <select
              aria-label="Bot to add"
              value={bot}
              style={{ flex: "1 1 160px" }}
              onChange={(e) => setBot(e.target.value)}
            >
              {BOTS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.rating}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              disabled={session.seats.length >= table.maxSeats}
              onClick={() => send({ type: "add_bot", bot })}
            >
              Add bot
            </button>
          </div>
        )}
        <div className="row">
          {table.isHost && (
            <button
              type="button"
              className="btn buy"
              data-testid="start"
              disabled={session.seats.length < 2}
              onClick={() => send({ type: "start" })}
            >
              Start the match
            </button>
          )}
          <button type="button" className="btn" onClick={() => send({ type: "leave" })}>
            {table.isHost ? "Close the table" : "Leave"}
          </button>
          {!table.isHost && <span className="muted small">Waiting for the host to start.</span>}
        </div>
      </section>
    </div>
  );
}
