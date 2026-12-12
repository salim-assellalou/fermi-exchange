// Every message that crosses between a client and the server, as plain JSON.
//
// Two layers: table messages are produced by the table runner and are the same whether the
// table runs on the server or inside the browser for offline practice; the rest (accounts,
// lobby, history) exists only between a client and the server.
import type {
  Input,
  Level,
  MatchConfig,
  OwnOrder,
  QuestionResult,
  Refusal,
  ScaleId,
  Side,
} from "../../engine/src/index.ts";

export const MAX_SEATS = 30;
export const SECONDS_OPTIONS = [45, 60, 90] as const;

/** The categories a table can draw its questions from. */
export const CATEGORIES = [
  { id: "mixed", name: "Mixed" },
  { id: "capitals", name: "Capitals" },
  { id: "countries", name: "Countries" },
  { id: "science", name: "Science and space" },
  { id: "general", name: "General" },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]["id"];
export const isCategory = (x: unknown): x is CategoryId => CATEGORIES.some((c) => c.id === x);

export interface SeatInfo {
  name: string;
  kind: "human" | "bot";
  rating: number;
  left: boolean;
}

/** One question as a client may see it before settlement: never the answer. */
export interface QuestionInfo {
  index: number;
  total: number;
  text: string;
  unit: string;
  scale: ScaleId;
  /** Multiple choice: one contract per option, each a yes/no market on that option. */
  options?: string[];
}

export interface TradeInfo {
  buyer: number;
  seller: number;
  price: number;
  qty: number;
  taker: number;
  /** Which option's contract traded, on a multiple-choice question. */
  contract?: number;
}

export type TableMsg =
  | { type: "seats"; seats: SeatInfo[] }
  | ({ type: "question"; closesAt: number; now: number } & QuestionInfo)
  | { type: "book"; bids: Level[]; asks: Level[]; contract?: number }
  | ({ type: "trade" } & TradeInfo)
  | {
      type: "own";
      position: number;
      avgCost: number | null;
      realized: number;
      orders: OwnOrder[];
      contract?: number;
    }
  | {
      type: "settled";
      index: number;
      /** The answer; on a multiple-choice question, the index of the right option. */
      answer: number;
      note: string | null;
      results: QuestionResult[];
      totals: number[];
      /** When the next question opens, or null after the last. */
      nextAt: number | null;
      now: number;
    }
  | { type: "match_end"; totals: number[]; standings: number[] }
  | { type: "reject"; reason: Refusal };

export type TableCommand =
  | { type: "place"; side: Side; price: number; qty: number; contract?: number }
  | { type: "cancel"; orderId: number }
  | { type: "cancel_all" }
  | { type: "leave" }
  /** Seen the answer; open the next question once every player is ready. */
  | { type: "ready" };

export interface Profile {
  id: string;
  name: string;
  /** The account's sign-in name, or null for a guest who has not made one. */
  username: string | null;
  rating: number;
  /** Rating deviation: the rating is trusted to about plus or minus twice this. */
  deviation: number;
  games: number;
  wins: number;
}

export interface TableSummary {
  id: string;
  host: string;
  seconds: number;
  seats: number;
  maxSeats: number;
  rated: boolean;
}

export interface TableState extends TableSummary {
  /** Short code to join a private table. */
  code: string;
  phase: "lobby" | "playing" | "over";
  seatList: SeatInfo[];
  /** Your seat, or null when watching. */
  seat: number | null;
  isHost: boolean;
}

export interface MatchSummary {
  id: string;
  endedAt: number;
  seconds: number;
  rated: boolean;
  seats: SeatInfo[];
  totals: number[];
  standings: number[];
  /** Your seat in that match. */
  seat: number;
  ratingBefore: number | null;
  ratingAfter: number | null;
}

export interface ReplayData {
  id: string;
  endedAt: number;
  config: MatchConfig;
  seats: SeatInfo[];
  questions: {
    text: string;
    unit: string;
    scale: ScaleId;
    answer: number;
    note: string | null;
    options?: string[];
  }[];
  inputs: Input[];
}

export type ClientMsg =
  | TableCommand
  | { type: "hello"; token?: string; name?: string }
  | { type: "rename"; name: string }
  /** Turns the current guest into an account that can sign in from any device. */
  | { type: "register"; username: string; password: string }
  | { type: "login"; username: string; password: string }
  /** Back to a fresh guest on this connection. */
  | { type: "logout" }
  /** Changes the password and signs every other device out. */
  | { type: "set_password"; current: string; next: string }
  | {
      type: "create_table";
      seconds: number;
      bots: string[];
      /** Not listed in the lobby; joined by code. */
      private?: boolean;
      maxSeats?: number;
      /** Which questions to draw; all of them when left out. */
      category?: CategoryId;
      /** Start at once, without waiting in the table lobby; needs two seats. */
      start?: boolean;
    }
  | { type: "join"; table: string }
  /** Wait for a rated table with players near your rating. */
  | { type: "queue"; seconds: number }
  | { type: "leave_queue" }
  | { type: "add_bot"; bot: string }
  | { type: "start" }
  | { type: "get_leaderboard" }
  | { type: "get_history" }
  | { type: "get_replay"; match: string };

export type ServerMsg =
  | TableMsg
  | { type: "welcome"; token: string; player: Profile }
  | { type: "profile"; player: Profile }
  | { type: "lobby"; tables: TableSummary[] }
  | { type: "table"; table: TableState | null }
  /** Your place in the quick-match queue, or null when you are not waiting. */
  | { type: "queue"; waiting: { seconds: number; since: number; now: number } | null }
  | { type: "rated"; before: number; after: number }
  | { type: "leaderboard"; rows: Profile[] }
  | { type: "history"; matches: MatchSummary[] }
  | { type: "replay"; replay: ReplayData }
  | { type: "error"; message: string };
