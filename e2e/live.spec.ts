import { expect, type Page, test } from "@playwright/test";
import { tableWith } from "./helpers.ts";

/** A table with no bots, the page seated at it, and a second player the test trades with. */
async function table(page: Page, baseURL: string) {
  const other = await tableWith(page, baseURL, { seconds: 90, category: "general" });
  const ticket = page.getByRole("region", { name: "Order ticket" });
  await ticket.getByLabel("Quantity in lots").fill("2");
  await ticket.getByLabel("Mid price").fill("100");
  await ticket.getByLabel("Spread in percent").fill("44");
  return {
    ticket,
    other,
    orders: page.getByRole("region", { name: "Open orders" }),
    status: page.getByTestId("live-status"),
    close: () => other.close(),
  };
}

test("a live quote follows the mid, the spread and the arrow keys with no Post button", async ({
  page,
  baseURL,
}) => {
  const { ticket, orders, status, close } = await table(page, baseURL!);
  // A 44% spread puts each side a factor of 1.2 from the mid: 83.3 and 120.
  await ticket.getByRole("button", { name: "Go live" }).click();
  await expect(orders.getByRole("row")).toHaveCount(2);
  await expect(orders).toContainText("2 at 83.3live");
  await expect(orders).toContainText("2 at 120live");
  await expect(status).toContainText("Bid 83.3 working");

  // One price step up: the mid is 101, so 101 / 1.2 = 84.17 down to 84.1, and 121.2 up to 122.
  await page.keyboard.press("ArrowUp");
  await expect(ticket.getByLabel("Mid price")).toHaveValue("101");
  await expect(orders).toContainText("2 at 84.1");
  await expect(orders).toContainText("2 at 122");
  await expect(orders.getByRole("row")).toHaveCount(2);

  // Ten steps with Shift: 111, so 92.5 and 133.2 up to 134.
  await page.keyboard.press("Shift+ArrowUp");
  await expect(orders).toContainText("2 at 92.5");
  await expect(orders).toContainText("2 at 134");

  // One step wider: 45%, a factor of 1.2042 each side. 111 / 1.2042 = 92.18 down to 92.1; the
  // ask, 133.66 up to 134, has not moved and keeps its order.
  await page.keyboard.press("ArrowRight");
  await expect(ticket.getByLabel("Spread in percent")).toHaveValue("45");
  await expect(orders).toContainText("2 at 92.1");
  await expect(orders).toContainText("2 at 134");

  // A typed mid waits for Enter: 200 / 1.2042 = 166.09 down to 166, and 240.83 up to 241.
  await ticket.getByLabel("Mid price").fill("200");
  await expect(ticket.getByRole("button", { name: "Move the quote to 200 (Enter)" })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(orders).toContainText("2 at 92.1");
  await ticket.getByLabel("Mid price").press("Enter");
  await expect(orders).toContainText("2 at 166");
  await expect(orders).toContainText("2 at 241");
  await expect(orders.getByRole("row")).toHaveCount(2);

  // Esc stops the quote and pulls both orders.
  await page.keyboard.press("Escape");
  await expect(orders.getByRole("row")).toHaveCount(0);
  await expect(ticket.getByRole("button", { name: "Go live" })).toBeVisible();
  close();
});

test("a filled side comes back or stays off, a hand cancel is respected, a crossing bid is held", async ({
  page,
  baseURL,
}) => {
  const { ticket, other, orders, status, close } = await table(page, baseURL!);
  await ticket.getByRole("button", { name: "Go live" }).click();
  await expect(orders.getByRole("row")).toHaveCount(2);

  // Keep quoting: the other player sells 2 into the bid, and the bid is back a second later.
  other.send({ type: "place", side: "sell", price: 83.3, qty: 2 });
  await expect(page.getByTestId("position")).toHaveText("+2");
  await expect(status).toContainText("Bid 83.3 filled, back in a moment");
  await expect(status).toContainText("Bid 83.3 working");
  await expect(orders.getByRole("row")).toHaveCount(2);

  // Stay off after a fill: the ask is lifted and is not replaced until it is re-armed.
  await ticket
    .getByLabel("After a fill, keep that side of the live quote off until I re-arm it")
    .check();
  other.send({ type: "place", side: "buy", price: 120, qty: 2 });
  await expect(page.getByTestId("position")).toHaveText("flat");
  await expect(status).toContainText("Ask off after a fill");
  await page.waitForTimeout(1500);
  await expect(orders.getByRole("row")).toHaveCount(1);
  await ticket.getByRole("button", { name: "Re-arm" }).click();
  await expect(orders).toContainText("2 at 120");
  await expect(orders.getByRole("row")).toHaveCount(2);

  // Cancelling the live bid by hand switches that side off; R puts it back.
  await orders.getByRole("button", { name: "Cancel bid of 2 at 83.3" }).click();
  await expect(status).toContainText("Bid off, you cancelled it");
  await page.waitForTimeout(1500);
  await expect(orders.getByRole("row")).toHaveCount(1);
  await page.keyboard.press("r");
  await expect(orders.getByRole("row")).toHaveCount(2);

  // Someone offers 5 at 150. Moving the mid to 200 wants a bid at 166, which would buy from
  // that offer, so the bid is held back and nothing trades.
  other.send({ type: "place", side: "sell", price: 150, qty: 5 });
  await ticket.getByLabel("Mid price").fill("200");
  await ticket.getByLabel("Mid price").press("Enter");
  await expect(status).toContainText("Bid held, 166 would trade with the ask at 150");
  await expect(orders).toContainText("2 at 240");
  await expect(orders.getByRole("row")).toHaveCount(1);
  await expect(page.getByTestId("position")).toHaveText("flat");
  // The offer goes away and the bid is placed.
  other.send({ type: "cancel_all" });
  await expect(orders).toContainText("2 at 166");
  await expect(orders.getByRole("row")).toHaveCount(2);
  close();
});

test("on a multiple-choice question a live quote stays with its option and stops when you leave it", async ({
  page,
  baseURL,
}) => {
  const other = await tableWith(page, baseURL!, { seconds: 45, category: "capitals" });

  // Option A, mid 40 with the starting spread of 10 points: bid 35, ask 45.
  const ticket = page.getByRole("region", { name: "Order ticket" });
  const orders = page.getByRole("region", { name: "Open orders" });
  await ticket.getByLabel("Mid price").fill("40");
  await ticket.getByRole("button", { name: "Go live" }).click();
  await expect(page.getByTestId("option-0")).toContainText("35 / 45");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("option-0")).toContainText("34 / 44");

  // Opening option B pulls the quote from A and leaves B untouched.
  await page.getByTestId("option-1").click();
  await expect(page.getByTestId("option-0")).toContainText("– / –");
  await expect(page.getByTestId("option-1")).toContainText("– / –");
  await expect(orders.getByRole("row")).toHaveCount(0);
  await expect(ticket.getByRole("button", { name: "Go live" })).toBeDisabled();
  await expect(ticket.getByLabel("Mid price")).toHaveValue("");
  other.close();
});
