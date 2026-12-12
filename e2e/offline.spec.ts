import { expect, test } from "@playwright/test";
import { noSidewaysScroll, playOut } from "./helpers.ts";

test("a practice match against bots trades through the order book", async ({ page }) => {
  await page.goto("/?offline&seconds=6");
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await page.getByTestId("open-market").click();
  await expect(page.getByTestId("question")).toBeVisible();
  await expect(page.getByTestId("position")).toHaveText("flat");

  // Post a two-sided quote from the ticket, then cancel one side from the open orders list.
  const ticket = page.getByRole("region", { name: "Order ticket" });
  await ticket.getByLabel("Quantity in lots").fill("3");
  await ticket.getByLabel("Bid").fill("0.000001");
  await ticket.getByLabel("Ask").fill("9e30");
  await ticket.getByRole("button", { name: "Post both" }).click();
  const orders = page.getByRole("region", { name: "Open orders" });
  await expect(orders.getByRole("row")).toHaveCount(2);
  await orders.getByRole("button", { name: /^Cancel ask of 3/ }).click();
  await expect(orders.getByRole("row")).toHaveCount(1);
  await expect(orders.getByRole("row")).toContainText("Bid");

  // No live mark-to-market anywhere: only realized points while trading.
  await expect(page.getByTestId("realized")).toBeVisible();
  await expect(page.getByText(/marked at|unrealized/i)).toHaveCount(0);

  await playOut(page);
  await expect(page.getByTestId("result")).toContainText(/won|2nd|3rd|4th/);
});

test("clicking a resting ask in the ladder buys it", async ({ page }) => {
  await page.goto("/?offline&seconds=45");
  await page.getByTestId("open-market").click();
  const ladder = page.getByRole("region", { name: "Order book" });
  // The best ask is the lowest ask row; its buy-side cell posts a bid at that price.
  const bestAsk = ladder.locator('.lrow:has(.price.sell) [data-side="buy"]').last();
  await bestAsk.click({ timeout: 30_000 });
  await expect(page.getByTestId("position")).toHaveText("+1", { timeout: 10_000 });
  await expect(page.getByRole("region", { name: "Trades" })).toContainText("You");
});

test("the trading screen fits a phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?offline&seconds=45");
  await noSidewaysScroll(page);
  await page.getByTestId("open-market").click();
  await expect(page.getByTestId("question")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Order book" }).locator(".lrow").first(),
  ).toBeVisible({
    timeout: 30_000,
  });
  await noSidewaysScroll(page);
  for (const route of ["algo", "rules", "leaderboard"]) {
    await page.goto(`/?offline#${route}`);
    await noSidewaysScroll(page);
  }
});

test("practice mode uses a bank published next to the page, with its categories", async ({
  page,
}) => {
  const capitals = ["France", "Japan", "Peru", "Kenya", "Canada"].map((country, i) => ({
    id: `capital-${i}`,
    text: `Capital of ${country}`,
    unit: "",
    options: ["Lima", "Nairobi", "Ottawa", "Paris", "Tokyo"],
    answer: [3, 4, 0, 1, 2][i],
  }));
  await page.route("**/bank.json", (route) => route.fulfill({ json: capitals }));
  await page.goto("/?offline&seconds=45");
  await page.getByRole("button", { name: "Capitals" }).click();
  await page.getByTestId("open-market").click();
  await expect(page.getByTestId("question")).toContainText("Capital of");
});

test("practice mode without a published bank offers no categories", async ({ page }) => {
  const looked = page.waitForResponse(/bank\.json$/);
  await page.goto("/?offline&seconds=45");
  await looked;
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await expect(page.getByRole("button", { name: "Capitals" })).toHaveCount(0);
});
