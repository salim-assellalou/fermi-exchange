// Quick match: players waiting for a rated table are grouped with others near their rating.
// The band a player accepts widens while they wait, and after a while they are seated anyway,
// with bots in the empty seats, so nobody waits long on a quiet server.
import { REFERENCE_BOTS, type ReferenceDef } from "../../engine/src/index.ts";

export interface Waiting {
  id: string;
  rating: number;
  /** When they joined the queue, in milliseconds. */
  since: number;
}

export interface MatchmakingOptions {
  /** Seats at a quick-match table. */
  seats: number;
  /** Rating distance accepted at first. */
  band: number;
  /** How much the band widens per `widenEveryMs` of waiting, up to `maxBand`. */
  widen: number;
  widenEveryMs: number;
  maxBand: number;
  /** A group smaller than a full table starts once its longest wait reaches this. */
  startAfterMs: number;
  /** A player nobody matched is seated with bots after this. */
  aloneAfterMs: number;
}

export const MATCHMAKING: MatchmakingOptions = {
  seats: 4,
  band: 100,
  widen: 50,
  widenEveryMs: 5000,
  maxBand: 400,
  startAfterMs: 5000,
  aloneAfterMs: 15_000,
};

export function bandOf(waited: number, options: MatchmakingOptions): number {
  const steps = Math.floor(waited / options.widenEveryMs);
  return Math.min(options.maxBand, options.band + options.widen * steps);
}

/**
 * Picks the groups that should sit down now. Whoever has waited longest goes first and takes
 * the closest-rated players inside their band. Everyone not returned keeps waiting.
 */
export function formGroups(
  queue: Waiting[],
  now: number,
  options: MatchmakingOptions = MATCHMAKING,
): Waiting[][] {
  const waiting = [...queue].sort((a, b) => a.since - b.since);
  const groups: Waiting[][] = [];
  const taken = new Set<string>();
  for (const lead of waiting) {
    if (taken.has(lead.id)) continue;
    const waited = now - lead.since;
    const band = bandOf(waited, options);
    const near = waiting
      .filter((other) => other !== lead && !taken.has(other.id))
      .filter((other) => Math.abs(other.rating - lead.rating) <= band)
      .sort(
        (a, b) =>
          Math.abs(a.rating - lead.rating) - Math.abs(b.rating - lead.rating) || a.since - b.since,
      )
      .slice(0, options.seats - 1);
    const group = [lead, ...near];
    const full = group.length === options.seats;
    const ready = group.length >= 2 && waited >= options.startAfterMs;
    const alone = waited >= options.aloneAfterMs;
    if (!full && !ready && !alone) continue;
    for (const member of group) taken.add(member.id);
    groups.push(group);
  }
  return groups;
}

/** The `count` reference bots rated closest to `rating`, for the empty seats. */
export function nearestBots(rating: number, count: number): ReferenceDef[] {
  return [...REFERENCE_BOTS]
    .sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating))
    .slice(0, Math.max(0, count));
}
