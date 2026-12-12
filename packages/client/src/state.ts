// Everything the screens show, rebuilt from the messages the transport delivers.
import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Level, OwnOrder } from "../../engine/src/index.ts";
import type {
  ClientMsg,
  MatchSummary,
  Profile,
  QuestionInfo,
  ReplayData,
  SeatInfo,
  ServerMsg,
  TableState,
  TableSummary,
  TradeInfo,
} from "../../protocol/src/index.ts";
import { LocalTransport, publishedBank, type Transport, WsTransport } from "./transport.ts";

type Of<T extends ServerMsg["type"]> = Extract<ServerMsg, { type: T }>;

export interface Round {
  question: QuestionInfo;
  settled: Of<"settled">;
  /** The viewer's own trades on that question. */
  myTrades: TradeInfo[];
}

export interface Own {
  position: number;
  avgCost: number | null;
  realized: number;
  orders: OwnOrder[];
}

export interface Game {
  question: (QuestionInfo & { closesAt: number }) | null;
  /** Server clock minus this device's clock, in milliseconds. */
  clockOffset: number;
  /** The first contract's book and account: the whole question unless it is multiple choice. */
  bids: Level[];
  asks: Level[];
  trades: TradeInfo[];
  own: Own;
  /** One book and one account per contract of the question, by contract number. */
  books: { bids: Level[]; asks: Level[] }[];
  owns: Own[];
  settled: Of<"settled"> | null;
  end: Of<"match_end"> | null;
  rounds: Round[];
  rated: { before: number; after: number } | null;
}

export interface Session {
  status: "connecting" | "online" | "offline" | "reconnecting";
  /** Practice mode has the full bank, so the categories can be offered. */
  fullBank: boolean;
  profile: Profile | null;
  lobby: TableSummary[];
  table: TableState | null;
  /** Waiting for a quick match: the time control and when the wait began, on this device's clock. */
  queue: { seconds: number; since: number } | null;
  seats: SeatInfo[];
  game: Game;
  leaderboard: Profile[] | null;
  history: MatchSummary[] | null;
  replay: ReplayData | null;
  notice: { text: string; id: number } | null;
}

export const FLAT: Own = { position: 0, avgCost: null, realized: 0, orders: [] };
const newGame = (): Game => ({
  question: null,
  clockOffset: 0,
  bids: [],
  asks: [],
  trades: [],
  own: FLAT,
  books: [],
  owns: [],
  settled: null,
  end: null,
  rounds: [],
  rated: null,
});

const INITIAL: Session = {
  status: "connecting",
  fullBank: false,
  profile: null,
  lobby: [],
  table: null,
  queue: null,
  seats: [],
  game: newGame(),
  leaderboard: null,
  history: null,
  replay: null,
  notice: null,
};

const REFUSALS: Record<string, string> = {
  not_trading: "Trading is closed.",
  bad_price: "That price is not valid on this market.",
  bad_contract: "That option is not part of this question.",
  bad_qty: "Quantity must be a whole number of lots.",
  too_many_orders: "You have too many open orders; cancel some first.",
  unknown_order: "That order is already gone.",
  left: "You have left this match.",
};

type Action =
  | ServerMsg
  | { type: "status"; status: Session["status"] }
  | { type: "full_bank" }
  | { type: "dismiss" };

function reduce(s: Session, msg: Action): Session {
  const game = s.game;
  switch (msg.type) {
    case "status":
      return { ...s, status: msg.status };
    case "full_bank":
      return { ...s, fullBank: true };
    case "dismiss":
      return { ...s, notice: null };
    case "welcome":
    case "profile":
      return { ...s, profile: msg.player };
    case "lobby":
      return { ...s, lobby: msg.tables };
    case "table": {
      const same = msg.table && s.table && msg.table.id === s.table.id;
      return {
        ...s,
        table: msg.table,
        seats: msg.table?.seatList ?? [],
        game: same ? game : newGame(),
      };
    }
    case "queue":
      return {
        ...s,
        queue: msg.waiting
          ? {
              seconds: msg.waiting.seconds,
              since: Date.now() - (msg.waiting.now - msg.waiting.since),
            }
          : null,
      };
    case "seats":
      return { ...s, seats: msg.seats };
    case "question":
      return {
        ...s,
        game: {
          ...game,
          question: msg,
          clockOffset: msg.now - Date.now(),
          bids: [],
          asks: [],
          trades: [],
          own: FLAT,
          books: [],
          owns: [],
          settled: null,
        },
      };
    case "book": {
      const contract = msg.contract ?? 0;
      const books = [...game.books];
      books[contract] = { bids: msg.bids, asks: msg.asks };
      return {
        ...s,
        game:
          contract === 0 ? { ...game, books, bids: msg.bids, asks: msg.asks } : { ...game, books },
      };
    }
    case "trade":
      return { ...s, game: { ...game, trades: [...game.trades, msg] } };
    case "own": {
      const contract = msg.contract ?? 0;
      const owns = [...game.owns];
      owns[contract] = msg;
      return { ...s, game: contract === 0 ? { ...game, owns, own: msg } : { ...game, owns } };
    }
    case "settled": {
      if (!game.question || game.rounds.some((r) => r.question.index === msg.index)) {
        return { ...s, game: { ...game, settled: msg, clockOffset: msg.now - Date.now() } };
      }
      const seat = s.table?.seat ?? -1;
      const myTrades = game.trades.filter((t) => t.buyer === seat || t.seller === seat);
      return {
        ...s,
        game: {
          ...game,
          settled: msg,
          clockOffset: msg.now - Date.now(),
          rounds: [...game.rounds, { question: game.question, settled: msg, myTrades }],
        },
      };
    }
    case "match_end":
      return { ...s, game: { ...game, end: msg } };
    case "rated":
      return { ...s, game: { ...game, rated: msg } };
    case "reject":
      return {
        ...s,
        notice: { text: REFUSALS[msg.reason] ?? "The order was refused.", id: Date.now() },
      };
    case "error":
      return { ...s, notice: { text: msg.message, id: Date.now() } };
    case "leaderboard":
      return { ...s, leaderboard: msg.rows };
    case "history":
      return { ...s, history: msg.matches };
    case "replay":
      return { ...s, replay: msg.replay };
    default:
      return s;
  }
}

export type Send = (msg: ClientMsg) => void;

/** Connects to the server, or falls back to offline practice when there is none. */
export function useSession(): { session: Session; send: Send } {
  const [session, dispatch] = useReducer(reduce, INITIAL);
  const transport = useRef<Transport | null>(null);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams(location.search);
    const goOffline = () => {
      transport.current = new LocalTransport(dispatch);
      dispatch({ type: "status", status: "offline" });
      publishedBank().then((bank) => {
        if (bank && !cancelled) dispatch({ type: "full_bank" });
      });
    };
    // A practice-only build (VITE_OFFLINE=1) never looks for a server: for hosts that allow
    // no connections out, such as an embedded page.
    const practiceOnly = import.meta.env.VITE_OFFLINE === "1";
    if (practiceOnly || params.has("offline") || location.protocol === "file:") {
      goOffline();
    } else {
      const url =
        import.meta.env.VITE_SERVER_URL ??
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
      const ws = new WsTransport(url, dispatch, (connected) =>
        dispatch({ type: "status", status: connected ? "online" : "reconnecting" }),
      );
      transport.current = ws;
      ws.connect().then((ok) => {
        if (ok || cancelled) return;
        ws.close();
        goOffline();
      });
    }
    return () => {
      cancelled = true;
      transport.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!session.notice) return;
    const timer = setTimeout(() => dispatch({ type: "dismiss" }), 3500);
    return () => clearTimeout(timer);
  }, [session.notice]);

  const send = useCallback<Send>((msg) => transport.current?.send(msg), []);
  return { session, send };
}
