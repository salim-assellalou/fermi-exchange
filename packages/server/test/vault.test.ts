import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Vault } from "../src/vault.ts";

const file = (questions: unknown) => {
  const path = join(mkdtempSync(join(tmpdir(), "fermi-exchange-bank-")), "bank.json");
  writeFileSync(path, JSON.stringify(questions));
  return path;
};

test("a bank file in the shape scripts/build-bank.ts writes is loaded and drawn from", () => {
  const vault = new Vault(
    file([
      { id: "area-FRA", text: "Area of France", unit: "km²", answer: 551695, source: "a dataset" },
      {
        id: "calc-pins",
        text: "Possible 4-digit PIN codes",
        unit: "codes",
        answer: 10000,
        note: "10⁴",
      },
      { id: "density-H", text: "Density of hydrogen gas", unit: "grams per cm³", answer: 8.988e-5 },
    ]),
  );
  assert.equal(vault.size, 3);
  const drawn = vault.draw(2, () => 0);
  assert.deepEqual(
    drawn.map((q) => [q.text, q.answer, q.scale, q.note]),
    [
      ["Area of France", 551695, "log", null],
      ["Possible 4-digit PIN codes", 10000, "log", "10⁴"],
    ],
  );
  // Where a figure comes from is for the maintainer; it is not part of what a table is sent.
  assert.equal(JSON.stringify(drawn).includes("a dataset"), false);
  assert.equal(vault.draw(10).length, 3);
});

test("a category draws only its own questions, and a capital is a multiple-choice question", () => {
  const vault = new Vault(
    file([
      { id: "area-FRA", text: "Area of France", unit: "km²", answer: 551695 },
      { id: "melt-Au", text: "Melting point of gold", unit: "kelvin", answer: 1337.33 },
      {
        id: "capital-FRA",
        text: "Capital of France",
        unit: "",
        answer: 3,
        options: ["Berlin", "Bern", "Brussels", "Paris"],
      },
    ]),
  );
  const [capital] = vault.draw(1, Math.random, "capitals");
  assert.deepEqual(
    [capital!.text, capital!.scale, capital!.answer, capital!.options],
    ["Capital of France", "linear", 3, ["Berlin", "Bern", "Brussels", "Paris"]],
  );
  assert.equal(vault.draw(1, Math.random, "science")[0]!.text, "Melting point of gold");
  // A category with too few questions for the match falls back to the whole bank.
  assert.equal(vault.draw(3, Math.random, "countries").length, 3);
});

test("a bank with a missing or impossible answer stops the server from starting", () => {
  const good = { id: "a", text: "A question", unit: "things", answer: 5 };
  for (const bad of [
    { ...good, answer: 0 },
    { ...good, answer: -3 },
    { ...good, text: "" },
    { ...good, id: undefined },
  ]) {
    assert.throws(() => new Vault(file([good, bad])), /bad question in the bank/);
  }
});
