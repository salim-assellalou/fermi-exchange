import { expect, test } from "@playwright/test";

test("two browsers that ask for a quick match land at the same rated table", async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await alice.goto("/?seconds=6");
  await bob.goto("/?seconds=6");
  await alice.getByTestId("quick-match").click();
  await expect(alice.getByTestId("queue-wait")).toContainText("Looking");
  await bob.getByTestId("quick-match").click();

  // A pair starts once the first of them has waited 5 s; bots take the other two seats.
  await expect(alice.getByTestId("question")).toBeVisible({ timeout: 15_000 });
  await expect(bob.getByTestId("question")).toHaveText(
    (await alice.getByTestId("question").textContent()) ?? "",
  );
  const players = alice.getByRole("region", { name: "Players" }).getByRole("row");
  await expect(players).toHaveCount(5);
  await expect(alice.getByRole("button", { name: "Leave match (counts as a loss)" })).toBeVisible();
});

test("a quick match can be cancelled while waiting", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("quick-match").click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("quick-match")).toBeVisible();
});
