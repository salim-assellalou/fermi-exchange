import { expect, test } from "@playwright/test";
import { playOut } from "./helpers.ts";

test("two people trade a rated match, then find it in history and replay it", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await alice.goto("/?seconds=6");
  await expect(alice.getByTestId("my-rating")).toHaveText("800");
  await alice.getByRole("button", { name: "General" }).click();
  await alice.getByTestId("open-table").click();
  const code = ((await alice.getByTestId("table-code").textContent()) ?? "").trim();
  expect(code).toMatch(/^[A-Z0-9]{4,}$/);

  await bob.goto(`/?seconds=6#join-${code}`);
  await expect(bob.getByTestId("table-code")).toHaveText(code);
  await expect(alice.getByRole("table").getByRole("row")).toHaveCount(2);
  await alice.getByTestId("start").click();

  // Alice bids 100 for 2 lots; Bob hits the bid by clicking it in his ladder.
  await expect(alice.getByTestId("question")).toBeVisible();
  const ticket = alice.getByRole("region", { name: "Order ticket" });
  await ticket.getByLabel("Quantity in lots").fill("2");
  await ticket.getByLabel("Bid").fill("100");
  await ticket.getByRole("button", { name: "Post bid" }).click();
  await bob.getByRole("region", { name: "Order ticket" }).getByLabel("Quantity in lots").fill("2");
  await bob.getByRole("button", { name: "Sell 2 at 100" }).click();
  await expect(alice.getByTestId("position")).toHaveText("+2");
  await expect(bob.getByTestId("position")).toHaveText("−2");

  await Promise.all([playOut(alice), playOut(bob)]);
  // One of them won the first question and every other question was flat, so ratings moved.
  const after = Number(await alice.getByTestId("rating-after").textContent());
  expect(after).not.toBe(800);
  await expect(bob.getByTestId("rating-after")).not.toHaveText("800");

  await alice.goto("/#history");
  const row = alice.getByTestId("history").getByRole("row").nth(1);
  await expect(row).toContainText(String(after));
  await row.getByRole("button", { name: "Replay" }).click();
  await expect(alice.getByRole("heading", { name: "Replay" })).toBeVisible();
  await expect(alice.getByTestId("replay-step")).toContainText("0 /");
  await alice.getByLabel("Position in the match").press("End");
  const [at, total] = ((await alice.getByTestId("replay-step").textContent()) ?? "")
    .split("/")
    .map(Number);
  expect(at).toBe(total);
  expect(total).toBeGreaterThan(10);
  await expect(alice.getByText("Question 5 of 5")).toBeVisible();

  await alice.goto("/#leaderboard");
  await expect(alice.getByTestId("leaderboard")).toContainText(String(after));
});
