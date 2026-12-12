// The question bank, held on the server. Clients receive a question's text when it opens and
// its answer only in the settlement message; nothing else in the server reads answers out.
import { readFileSync } from "node:fs";
import { checkBank, drawQuestions } from "../../../questions/draw.ts";
import { type BankQuestion, SAMPLE_BANK } from "../../../questions/sample.ts";
import type { CategoryId } from "../../protocol/src/index.ts";
import type { TableQuestion } from "../../table/src/index.ts";

export class Vault {
  private readonly bank: BankQuestion[];

  /** `path` is a JSON file with the same shape as the sample; without it the sample is used. */
  constructor(path?: string) {
    const bank: unknown = path ? JSON.parse(readFileSync(path, "utf8")) : SAMPLE_BANK;
    checkBank(bank);
    this.bank = bank;
  }

  get size(): number {
    return this.bank.length;
  }

  /** Draws `count` different questions at random, from one category when it has enough. */
  draw(
    count: number,
    random: () => number = Math.random,
    category: CategoryId = "mixed",
  ): TableQuestion[] {
    return drawQuestions(this.bank, count, random, category);
  }
}
