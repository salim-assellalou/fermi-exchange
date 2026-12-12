// Players and finished matches. Kept in memory and, when a directory is given, written to
// JSON files there: players.json rewritten on change, one file per match. That is enough for
// one server process; several processes would need a real database behind the same methods.
//
// Every file is written to a temporary name and renamed into place, so a crash mid-write
// leaves the previous file. A file that exists but cannot be read stops the server from
// starting: carrying on would overwrite every account with an empty list.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Input, MatchConfig } from "../../engine/src/index.ts";
import type { SeatInfo } from "../../protocol/src/index.ts";
import type { TableQuestion } from "../../table/src/index.ts";
import type { PairStats } from "./collusion.ts";
import type { Rating } from "./glicko2.ts";

export interface PlayerRecord extends Rating {
  id: string;
  token: string;
  name: string;
  games: number;
  wins: number;
  /** Set once the player has made an account; a guest has none. */
  username?: string;
  passwordSalt?: string;
  passwordHash?: string;
  /** True once the player appears in a stored match. */
  kept?: boolean;
}

export interface MatchRecord {
  id: string;
  endedAt: number;
  seconds: number;
  rated: boolean;
  config: MatchConfig;
  seats: SeatInfo[];
  /** Player id per seat; null for bots. */
  players: (string | null)[];
  questions: TableQuestion[];
  inputs: Input[];
  totals: number[];
  standings: number[];
  /** Rating before and after per seat; null where unrated. */
  ratings: ({ before: number; after: number } | null)[];
  /** For rated matches: what each pair of people traded with each other. */
  pairs?: PairStats[];
}

/** The parsed file, or null when there is none. Any other failure is thrown. */
function readJson<T>(path: string): T | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${path} is damaged and cannot be read; restore it or move it away`);
  }
}

function writeJson(path: string, value: unknown): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(value));
  renameSync(temporary, path);
}

const worthKeeping = (p: PlayerRecord) => Boolean(p.username) || p.games > 0 || p.kept === true;

export class Store {
  private players = new Map<string, PlayerRecord>();
  private byToken = new Map<string, PlayerRecord>();
  private byUsername = new Map<string, PlayerRecord>();
  private matches = new Map<string, MatchRecord>();
  private readonly dir: string | null;
  private dirty = false;

  constructor(dir: string | null = null) {
    this.dir = dir;
    if (!dir) return;
    mkdirSync(join(dir, "matches"), { recursive: true });
    const saved = readJson<PlayerRecord[]>(join(dir, "players.json"));
    for (const player of saved ?? []) this.index(player);
    for (const id of readJson<string[]>(join(dir, "matches.json")) ?? []) {
      try {
        const match = readJson<MatchRecord>(join(dir, "matches", `${id}.json`));
        if (match) this.matches.set(id, match);
        else console.error(`match ${id} is in the index but its file is missing; skipped`);
      } catch (error) {
        // One unreadable match must not take the others down with it.
        console.error(`match ${id} could not be read; skipped`, error);
      }
    }
  }

  private index(player: PlayerRecord): void {
    this.players.set(player.id, player);
    this.byToken.set(player.token, player);
    if (player.username) this.byUsername.set(player.username.toLowerCase(), player);
  }

  playerByToken(token: string): PlayerRecord | undefined {
    return this.byToken.get(token);
  }

  player(id: string): PlayerRecord | undefined {
    return this.players.get(id);
  }

  addPlayer(player: PlayerRecord): void {
    this.index(player);
    if (worthKeeping(player)) this.savePlayers();
  }

  /** Usernames are unique without regard to case. */
  playerByUsername(username: string): PlayerRecord | undefined {
    return this.byUsername.get(username.toLowerCase());
  }

  /** Turns a guest into an account, or changes an account's password. */
  setCredentials(player: PlayerRecord, username: string, salt: string, hash: string): void {
    if (player.username) this.byUsername.delete(player.username.toLowerCase());
    player.username = username;
    player.passwordSalt = salt;
    player.passwordHash = hash;
    this.byUsername.set(username.toLowerCase(), player);
    this.savePlayers();
  }

  /** Gives a player a new token, so every other device has to sign in again. */
  rotateToken(player: PlayerRecord, token: string): void {
    this.byToken.delete(player.token);
    player.token = token;
    this.byToken.set(token, player);
    this.savePlayers();
  }

  /** Forgets a guest who never played, for example one replaced by a sign-in. */
  removePlayer(player: PlayerRecord): void {
    this.players.delete(player.id);
    this.byToken.delete(player.token);
    if (player.username) this.byUsername.delete(player.username.toLowerCase());
    if (worthKeeping(player)) this.savePlayers();
  }

  /**
   * Writes the players worth keeping: accounts, and guests who have played. A guest who only
   * connected lives in memory, so visitors and crawlers do not grow the file.
   */
  savePlayers(): void {
    this.dirty = false;
    if (!this.dir) return;
    writeJson(join(this.dir, "players.json"), [...this.players.values()].filter(worthKeeping));
  }

  /** Notes a small change (a new display name) to be written by the next `flush`. */
  touch(): void {
    this.dirty = true;
  }

  flush(): void {
    if (this.dirty) this.savePlayers();
  }

  /** Every player in memory, for housekeeping. */
  allPlayers(): PlayerRecord[] {
    return [...this.players.values()];
  }

  /** Players with at least one rated match, best first. */
  leaderboard(limit: number): PlayerRecord[] {
    return [...this.players.values()]
      .filter((player) => player.games > 0)
      .sort((a, b) => b.rating - a.rating)
      .slice(0, limit);
  }

  addMatch(match: MatchRecord): void {
    this.matches.set(match.id, match);
    // Whoever played it must still exist after a restart, for their history.
    for (const id of match.players) {
      const player = id ? this.players.get(id) : undefined;
      if (player && !player.kept) {
        player.kept = true;
        this.dirty = true;
      }
    }
    if (!this.dir) return;
    writeJson(join(this.dir, "matches", `${match.id}.json`), match);
    writeJson(join(this.dir, "matches.json"), [...this.matches.keys()]);
    this.flush();
  }

  match(id: string): MatchRecord | undefined {
    return this.matches.get(id);
  }

  allMatches(): MatchRecord[] {
    return [...this.matches.values()];
  }

  /** A player's finished matches, newest first. */
  matchesOf(playerId: string, limit: number): MatchRecord[] {
    return [...this.matches.values()]
      .filter((match) => match.players.includes(playerId))
      .sort((a, b) => b.endedAt - a.endedAt)
      .slice(0, limit);
  }
}
