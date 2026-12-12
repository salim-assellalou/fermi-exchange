import { expect, test } from "@playwright/test";
import { tableWith } from "./helpers.ts";

test("a mid price and a spread post a bid and an ask, and a new quote replaces the old one", async ({
  page,
  baseURL,
}) => {
  // A table with no bots, so the quotes rest untouched.
  const other = await tableWith(page, baseURL!, { seconds: 45, category: "general" });

  const ticket = page.getByRole("region", { name: "Order ticket" });
  const orders = page.getByRole("region", { name: "Open orders" });
  await ticket.getByLabel("Quantity in lots").fill("2");
  await expect(ticket.getByRole("button", { name: "Post quote" })).toBeDisabled();
  await ticket.getByLabel("Mid price").fill("100");
  await ticket.getByLabel("Spread in percent").fill("44");
  // A 44% spread puts each side a factor of 1.2 from the mid: 83.3 and 120.
  await expect(page.getByTestId("quote-preview")).toHaveText("Bid 83.3 · Ask 120 · 2 lots each");
  await ticket.getByRole("button", { name: "Post quote" }).click();
  await expect(orders.getByRole("row")).toHaveCount(2);
  await expect(orders).toContainText("2 at 83.3");
  await expect(orders).toContainText("2 at 120");

  // The book now has both sides, so its mid can be taken: sqrt(83.3 x 120) = 99.98.
  await ticket.getByRole("button", { name: "Book mid" }).click();
  await expect(ticket.getByLabel("Mid price")).toHaveValue("99.98");

  // Moving the mid to 200 replaces the two orders: 200 / 1.2 = 166.67, down to 166, and 240.
  await ticket.getByLabel("Mid price").fill("200");
  await ticket.getByRole("button", { name: "Post quote" }).click();
  await expect(orders).toContainText("2 at 166");
  await expect(orders).toContainText("2 at 240");
  await expect(orders.getByRole("row")).toHaveCount(2);

  // With the box unticked a wider quote is added outside the first: 200 / sqrt(2) = 141.4,
  // down to 141, and 200 x sqrt(2) = 282.8, up to 283.
  await ticket.getByLabel("Cancel my open orders here first").uncheck();
  await ticket.getByLabel("Spread in percent").fill("100");
  await ticket.getByRole("button", { name: "Post quote" }).click();
  await expect(orders.getByRole("row")).toHaveCount(4);
  await expect(orders).toContainText("2 at 141");
  await expect(orders).toContainText("2 at 283");
  other.close();
});
