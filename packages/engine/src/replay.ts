// A match is fully determined by its config and its inputs in order, so a server that logs
// the inputs can rebuild any match exactly: for replays, audits and tests.
import {
  createMatch,
  type Match,
  type MatchConfig,
  openQuestion,
  settle,
  step,
  submit,
} from "./match.ts";
import type { ScaleId } from "./scales.ts";
import type { Command, Event, Player } from "./types.ts";

export type Input =
  | { kind: "open"; t: number; scale?: ScaleId; contracts?: number }
  | { kind: "submit"; t: number; player: Player; command: Command }
  | { kind: "step"; t: number }
  | { kind: "settle"; t: number; answer: number | number[] };

export function applyInput(match: Match, input: Input): Event[] {
  switch (input.kind) {
    case "open":
      return openQuestion(match, input.t, input.scale, input.contracts);
    case "submit": {
      const result = submit(match, input.player, input.command, input.t);
      return result.ok ? result.events : [];
    }
    case "step":
      return step(match, input.t);
    case "settle":
      return settle(match, input.answer, input.t);
  }
}

export function replay(config: MatchConfig, inputs: Input[]): { match: Match; events: Event[] } {
  const match = createMatch(config);
  const events = inputs.flatMap((input) => applyInput(match, input));
  return { match, events };
}
