import { expect, test } from "@playwright/test";

test("the example bot runs against the benchmarks in the page", async ({ page }) => {
  await page.goto("/?offline#algo");
  await page.getByTestId("run-bot").click();
  const result = page.getByTestId("algo-result");
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result.getByRole("row")).toHaveCount(8);
  await expect(result).toContainText("Your bot");
  await expect(result.getByRole("row").filter({ hasText: "Ivy" })).toContainText("400");
});

test("a bot that throws is reported, not run", async ({ page }) => {
  await page.goto("/?offline#algo");
  await page
    .getByLabel("Bot source")
    .fill("export default function createBot() { throw new Error('boom'); }");
  await page.getByTestId("run-bot").click();
  await expect(page.getByText("boom", { exact: true })).toBeVisible({ timeout: 30_000 });
});
