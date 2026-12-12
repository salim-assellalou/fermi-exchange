// Picking a match's questions from a bank. The server draws from its own bank this way, and so
// does practice mode in the page when the page was published with a bank next to it.
import type { CategoryId } from "../packages/protocol/src/index.ts";
import type { TableQuestion } from "../packages/table/src/index.ts";
import type { BankQuestion } from "./sample.ts";

// A question's category is read off the start of its id, as `scripts/build-bank.ts` writes it.
const BY_PREFIX: Record<string, CategoryId> = {
  area: "countries",
  pop: "countries",
  gdp: "countries",
  co2: "countries",
  power: "countries",
  planet: "science",
  moon: "science",
  star: "science",
  melt: "science",
  boil: "science",
  sublime: "science",
  density: "science",
  mass: "science",
  calc: "general",
  capital: "capitals",
};

export const categoryOf = (id: string): CategoryId => BY_PREFIX[id.split("-")[0]!] ?? "general";

/** Throws on an empty bank or on a question the table could not run. */
export function checkBank(bank: unknown): asserts bank is BankQuestion[] {
  if (!Array.isArray(bank) || bank.length === 0) throw new Error("the question bank is empty");
  for (const q of bank as BankQuestion[]) {
    const choice = q.options
      ? q.options.length >= 2 &&
        new Set(q.options).size === q.options.length &&
        Number.isInteger(q.answer) &&
        q.answer < q.options.length
      : q.unit && q.answer > 0 && Number.isFinite(q.answer);
    if (!q.id || !q.text || !choice || !(q.answer >= 0)) {
      throw new Error(`bad question in the bank: ${JSON.stringify(q).slice(0, 80)}`);
    }
  }
}

/** Draws `count` different questions at random, from one category when it has enough. */
export function drawQuestions(
  bank: readonly BankQuestion[],
  count: number,
  random: () => number = Math.random,
  category: CategoryId = "mixed",
): TableQuestion[] {
  const inCategory = bank.filter((q) => categoryOf(q.id) === category);
  const pool = category !== "mixed" && inCategory.length >= count ? inCategory : [...bank];
  const picked: TableQuestion[] = [];
  while (picked.length < count && pool.length > 0) {
    const [q] = pool.splice(Math.floor(random() * pool.length), 1) as [BankQuestion];
    picked.push({
      text: q.text,
      unit: q.unit,
      scale: q.options ? "linear" : "log",
      ...(q.options ? { options: q.options } : {}),
      answer: q.answer,
      note: q.note ?? null,
      difficulty: q.difficulty,
    });
  }
  return picked;
}
