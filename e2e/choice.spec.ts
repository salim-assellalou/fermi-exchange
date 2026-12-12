import { expect, test } from "@playwright/test";
import { tableWith } from "./helpers.ts";

test("a multiple-choice question trades each option in its own book", async ({ page, baseURL }) => {
  const bob = await tableWith(page, baseURL!, { seconds: 6, category: "capitals" });

  // Three options, three books. Bob offers 2 lots of option B at 50.
  await expect(page.getByRole("tab")).toHaveCount(3);
  await expect(page.getByTestId("option-1")).toContainText("777 km");
  bob.send({ type: "place", side: "sell", price: 50, qty: 2, contract: 1 });
  await expect(page.getByTestId("option-1")).toContainText("– / 50");
  await expect(page.getByTestId("option-0")).toContainText("– / –");

  // Buying on option B changes the position in B only.
  await page.getByTestId("option-1").click();
  const ticket = page.getByRole("region", { name: "Order ticket" });
  await ticket.getByLabel("Quantity in lots").fill("2");
  await ticket.getByLabel("Bid").fill("50");
  await ticket.getByRole("button", { name: "Post bid" }).click();
  await expect(page.getByTestId("position")).toHaveText("+2");
  await expect(page.getByTestId("option-1")).toContainText("+2");
  await page.getByTestId("option-0").click();
  await expect(page.getByTestId("position")).toHaveText("flat");

  // B is right: 2 lots bought at 50 settle at 100, so the question pays 2 x 50 = 100 points.
  await expect(page.getByTestId("answer")).toHaveText("B. 777 km", { timeout: 15_000 });
  const settlement = page.getByRole("region", { name: "Settlement" });
  await expect(settlement.getByRole("row").filter({ hasText: "This question" })).toContainText(
    "+100",
  );
  await expect(page.getByText("The Seine is 777 km long.")).toBeVisible();
  bob.close();
});
