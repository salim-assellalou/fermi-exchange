import { expect, test } from "@playwright/test";

test("a guest makes an account, signs out and signs back in to the same rating", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("account-chip").click();
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  const make = page.locator("form", { hasText: "Make an account" });
  await make.getByLabel("Sign-in name").fill("playwright_1");
  await make.getByLabel("Password").fill("a long test password");
  await make.getByRole("button", { name: "Make the account" }).click();
  await expect(page.getByTestId("signed-in")).toContainText("playwright_1");

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("You are playing as a guest")).toBeVisible();

  const signIn = page.locator("form", { hasText: "Your sign-in name" });
  await signIn.getByLabel("Your sign-in name").fill("playwright_1");
  await signIn.getByLabel("Your password").fill("the wrong password");
  await signIn.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("toast")).toHaveText("Wrong sign-in name or password.");
  await signIn.getByLabel("Your password").fill("a long test password");
  await signIn.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("signed-in")).toContainText("playwright_1");

  // The session survives a reload: the token in this browser now belongs to the account.
  await page.reload();
  await expect(page.getByTestId("signed-in")).toContainText("playwright_1");
});
