// Replays a finished match by feeding its logged inputs back through the engine.
import { useEffect, useMemo, useState } from "react";
import { applyInput, bookView, createMatch, playerView } from "../../../engine/src/index.ts";
import { fmtAnswer, fmtPlace, fmtPoints, fmtPrice, pointsClass } from "../format.ts";
import type { Session } from "../state.ts";

export function Replay({ session }: { session: Session }) {
  const replay = session.replay;
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [option, setOption] = useState(0);
  const total = replay?.inputs.length ?? 0;
  // Start over when another match loads.
  const [loaded, setLoaded] = useState(replay?.id);
  if (loaded !== replay?.id) {
    setLoaded(replay?.id);
    setStep(0);
  }
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setStep((s) => (s >= total ? s : s + 1)), 120);
    return () => clearInterval(timer);
  }, [playing, total]);

  const view = useMemo(() => {
    if (!replay) return null;
    const match = createMatch(replay.config);
    let openedAt = 0;
    for (const input of replay.inputs.slice(0, step)) {
      if (input.kind === "open") openedAt = input.t;
      applyInput(match, input);
    }
    const last = replay.inputs[step - 1];
    return { match, elapsed: last ? (last.t - openedAt) / 1000 : 0 };
  }, [replay, step]);

  if (!replay || !view) {
    return (
      <div className="page">
        <h1>Replay</h1>
        <p className="muted">
          Pick a match from <a href="#history">your matches</a>.
        </p>
      </div>
    );
  }
  const { match } = view;
  const question = replay.questions[Math.max(0, match.question)];
  const scale = question?.scale ?? "log";
  const options = question?.options;
  // The option on screen, as long as the question being replayed has that many.
  const contract = options && option < match.books.length ? option : 0;
  const book = bookView(match, 8, contract);
  const settled = match.phase === "settled" || match.phase === "over";
  return (
    <div className="page">
      <h1>Replay</h1>
      <section className="card strong">
        <p className="small muted">
          {match.question < 0
            ? "Before the first question"
            : `Question ${match.question + 1} of ${replay.config.questions} · ${view.elapsed.toFixed(1)} s in`}
        </p>
        <p className="qtext">
          {question?.text ?? "This question was not settled because the match was abandoned."}
        </p>
        {settled && question && (
          <p>
            Answer{" "}
            <b className="sell">
              {options
                ? `${"ABCDEFGH"[question.answer]}. ${options[question.answer]}`
                : fmtAnswer(question.answer, scale)}
            </b>{" "}
            <span className="muted">{scale === "log" ? question.unit : ""}</span>
          </p>
        )}
        <div className="row">
          <button type="button" className="btn small" onClick={() => setPlaying((p) => !p)}>
            {playing ? "Pause" : "Play"}
          </button>
          <input
            type="range"
            aria-label="Position in the match"
            min={0}
            max={total}
            value={step}
            style={{ flex: "1 1 240px" }}
            onChange={(e) => setStep(Number(e.target.value))}
          />
          <span className="small muted num" data-testid="replay-step">
            {step} / {total}
          </span>
        </div>
      </section>
      <div className="cols">
        <section className="card main">
          <h3>Order book</h3>
          {options && (
            <div className="row">
              {options.map((text, i) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: an option is its index
                  key={i}
                  type="button"
                  className="btn small"
                  aria-pressed={i === contract}
                  onClick={() => setOption(i)}
                >
                  {"ABCDEFGH"[i]}. {text}
                </button>
              ))}
            </div>
          )}
          <table>
            <thead>
              <tr>
                <th className="r">Bids</th>
                <th className="r">Price</th>
                <th>Asks</th>
              </tr>
            </thead>
            <tbody>
              {[...book.asks].reverse().map((l) => (
                <tr key={`a${l.tick}`}>
                  <td />
                  <td className="r sell">{fmtPrice(l.price, scale)}</td>
                  <td className="num">{l.qty}</td>
                </tr>
              ))}
              {book.bids.map((l) => (
                <tr key={`b${l.tick}`}>
                  <td className="r">{l.qty}</td>
                  <td className="r buy">{fmtPrice(l.price, scale)}</td>
                  <td />
                </tr>
              ))}
              {book.asks.length + book.bids.length === 0 && (
                <tr>
                  <td colSpan={3} className="muted">
                    The book is empty.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="small muted">
            {(match.tapes[contract] ?? []).length} trades so far on this{" "}
            {options ? "option" : "question"}.
          </p>
        </section>
        <section className="card side">
          <h3>Players</h3>
          <table>
            <thead>
              <tr>
                <th>Player</th>
                <th className="r">Position</th>
                <th className="r">Realized</th>
                <th className="r">Match</th>
              </tr>
            </thead>
            <tbody>
              {[...replay.seats.entries()].map(([i, s]) => {
                const own = playerView(match, i, contract);
                return (
                  <tr key={i}>
                    <td>{s.name}</td>
                    <td className="r">{own.position}</td>
                    <td className={`r ${pointsClass(own.realized)}`}>{fmtPoints(own.realized)}</td>
                    <td className="r">{fmtPlace(match.totals[i] ?? 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
