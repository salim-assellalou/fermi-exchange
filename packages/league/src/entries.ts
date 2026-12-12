import { makeReferenceBot, REFERENCE_BOTS } from "../../engine/src/index.ts";
import type { Entry } from "./tournament.ts";

/** The six reference bots as league benchmarks, each with its own estimate quality. */
export const BENCHMARKS: Entry[] = REFERENCE_BOTS.map((def) => ({
  id: def.id,
  name: def.name,
  benchmark: true,
  noise: def.noise,
  make: (rng) => makeReferenceBot(def, rng),
}));
