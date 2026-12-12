import { useEffect, useRef } from "react";
import { Account } from "./screens/Account.tsx";
import { Algo } from "./screens/Algo.tsx";
import { History, Leaderboard, Rules } from "./screens/Info.tsx";
import { Lobby, TableLobby } from "./screens/Lobby.tsx";
import { Replay } from "./screens/Replay.tsx";
import { Trading } from "./screens/Trading.tsx";
import { useSession } from "./state.ts";
import { go, useHash } from "./ui.tsx";

const NAV = [
  ["play", "Play"],
  ["algo", "Algo"],
  ["leaderboard", "Leaderboard"],
  ["history", "History"],
  ["rules", "Rules"],
] as const;

export function App() {
  const { session, send } = useSession();
  const hash = useHash() || "play";
  const route = hash.startsWith("join-") ? "play" : hash;

  // A shared link like #join-ABCD sits the visitor down at that table.
  useEffect(() => {
    if (hash.startsWith("join-") && session.status === "online" && session.profile) {
      send({ type: "join", table: hash.slice(5) });
      go("play");
    }
  }, [hash, session.status, session.profile, send]);

  // A match that starts while another page is open (a quick match found its players) brings
  // the player to the table.
  const playing = session.table?.phase === "playing" ? session.table.id : null;
  const seated = session.table?.seat != null;
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (playing && seated && shown.current !== playing) {
      shown.current = playing;
      if (route !== "play") go("play");
    }
  }, [playing, seated, route]);

  let screen = <Lobby session={session} send={send} />;
  if (session.status === "connecting") screen = <div className="page muted">Connecting…</div>;
  else if (route === "algo") screen = <Algo />;
  else if (route === "account") screen = <Account session={session} send={send} />;
  else if (route === "leaderboard") screen = <Leaderboard session={session} send={send} />;
  else if (route === "history") screen = <History session={session} send={send} />;
  else if (route === "replay") screen = <Replay session={session} />;
  else if (route === "rules") screen = <Rules />;
  else if (session.table?.phase === "lobby") screen = <TableLobby session={session} send={send} />;
  else if (session.table) screen = <Trading session={session} send={send} />;

  return (
    <>
      <header className="top">
        <a className="logo" href="#play">
          Fermi Exchange
        </a>
        <nav className="nav" aria-label="Main">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#${id}`} aria-current={route === id ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
        {session.profile && (
          <a className="chip num" href="#account" title="Your account" data-testid="account-chip">
            {session.profile.name} ·{" "}
            <b data-testid="my-rating">
              {session.status === "offline" ? "practice" : session.profile.rating}
            </b>
          </a>
        )}
      </header>
      <main>{screen}</main>
      {session.notice && (
        <div className="toast" role="status" data-testid="toast">
          {session.notice.text}
        </div>
      )}
    </>
  );
}
