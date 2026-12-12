import { useRef, useState } from "react";
import example from "../../../../bots/example-quoter.js?raw";
import type { Ladder } from "../../../league/src/tournament.ts";

type Status =
  | { kind: "idle" }
  | { kind: "running"; done: number; tables: number }
  | { kind: "error"; message: string }
  | { kind: "done"; ladder: Ladder; lastError: string | null };

export function Algo() {
  const [source, setSource] = useState(example);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const worker = useRef<Worker | null>(null);

  const run = () => {
    worker.current?.terminate();
    const w = new Worker(new URL("../algo.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    const tables = 150;
    setStatus({ kind: "running", done: 0, tables });
    // A bot that never returns would hang the worker; stop waiting after a minute.
    const timeout = setTimeout(() => {
      w.terminate();
      setStatus({
        kind: "error",
        message: "The run took over a minute and was stopped. Does your bot loop forever?",
      });
    }, 60_000);
    w.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === "progress")
        return setStatus({ kind: "running", done: msg.done, tables: msg.tables });
      clearTimeout(timeout);
      w.terminate();
      setStatus(
        msg.type === "done"
          ? { kind: "done", ladder: msg.ladder, lastError: msg.lastError }
          : { kind: "error", message: msg.message },
      );
    };
    w.postMessage({ source, tables, seed: 2026 });
  };

  return (
    <div className="page">
      <section style={{ display: "grid", gap: 8, maxWidth: "75ch" }}>
        <h1>Algo league</h1>
        <p>
          Code a bot and it trades against other bots, never against people. Each round a hidden
          value is drawn and every bot gets its own noisy estimate of it. A submitted bot's estimate
          is within ×1.5 of the truth about half the time. Skill is combining that signal with what
          the order book shows.
        </p>
      </section>
      <div className="cols">
        <section className="card main">
          <h2>Your bot</h2>
          <label>
            One JavaScript file with a default export
            <textarea
              aria-label="Bot source"
              spellCheck={false}
              wrap="off"
              value={source}
              style={{ minHeight: 420 }}
              onChange={(e) => setSource(e.target.value)}
            />
          </label>
          <div className="row">
            <button
              type="button"
              className="btn buy"
              data-testid="run-bot"
              disabled={status.kind === "running"}
              onClick={run}
            >
              {status.kind === "running"
                ? `Running ${status.done} / ${status.tables}`
                : "Run 150 tables"}
            </button>
            <button type="button" className="btn" onClick={() => setSource(example)}>
              Reset to the example
            </button>
          </div>
          {status.kind === "error" && <p className="neg">{status.message}</p>}
        </section>
        <div className="side">
          <section className="card">
            <h2>Result</h2>
            {status.kind === "done" ? (
              <>
                <table data-testid="algo-result">
                  <thead>
                    <tr>
                      <th>Bot</th>
                      <th className="r">Rating</th>
                      <th className="r">95% range</th>
                      <th className="r">Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {status.ladder.rows.map((r) => (
                      <tr key={r.id} className={r.benchmark ? "" : "me"}>
                        <td>{r.name}</td>
                        <td className="r">{r.rating}</td>
                        <td className="r muted">
                          {r.low}–{r.high}
                        </td>
                        <td className="r">{r.score.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {status.lastError && (
                  <p className="neg small">Some calls failed. Last error: {status.lastError}</p>
                )}
                <p className="small muted">
                  Score is the mean result against each bot it sat with, counting 1 for a win, 0.5
                  for a draw and 0 for a loss. Ivy is held at 400.
                </p>
              </>
            ) : (
              <p className="muted small">
                Run your bot to see where it lands among the six benchmarks.
              </p>
            )}
          </section>
          <section className="card">
            <h3>The interface</h3>
            <p className="small">
              <code>onRound(info)</code> gets <code>signal</code>, <code>noise</code>,{" "}
              <code>seconds</code>, <code>seat</code>, <code>players</code>, <code>scale</code>.
            </p>
            <p className="small">
              <code>onTick(view)</code> runs every 250 simulated ms with <code>bids</code>,{" "}
              <code>asks</code> (price, qty per level), <code>trades</code>, <code>position</code>,{" "}
              <code>avgCost</code>, <code>realized</code>, <code>orders</code>,{" "}
              <code>timeLeft</code>, and returns the commands <code>place</code> (side, price, qty),{" "}
              <code>cancel</code> (orderId) and <code>cancelAll</code>.
            </p>
            <p className="small muted">
              To enter the league, add your file to the <code>bots/</code> folder of the repository
              in a pull request. The tournament runs in CI.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
