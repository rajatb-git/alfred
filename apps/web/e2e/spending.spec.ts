import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test("connects a card through Plaid, sets a budget, and says what was spent", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/spending");
  await page.getByLabel("Client ID").fill("id");
  await page.getByLabel("Production secret").fill("wrong");
  await page.getByRole("button", { name: "Save keys" }).click();
  await expect(page.getByRole("alert")).toContainText("Plaid turned the keys down");
  await page.getByLabel("Production secret").fill("good-secret");
  await page.getByRole("button", { name: "Save keys" }).click();

  await page.getByRole("button", { name: "Connect a card" }).click();
  await expect(page.getByRole("link", { name: "Open Plaid" })).toHaveAttribute(
    "href",
    /^https:\/\/secure\.plaid\.example\//,
  );
  // The pretend Plaid says it's done without the page being opened.
  const bank = page.getByRole("listitem", { name: "Capital One" });
  await expect(bank).toContainText("Venture, ending 4421");
  // A coffee and four purchases. Paying the card isn't spending.
  await expect(page.getByText("$200.45", { exact: true })).toBeVisible();

  const double = page.getByRole("listitem").filter({ hasText: "may have charged you twice" });
  await expect(double).toContainText("$32.00");
  await double.getByRole("button").click();
  await expect(double).toHaveCount(0);

  await page.getByLabel("Budget for").selectOption("Dining");
  await page.getByLabel("Dollars a month").fill("50");
  await page.getByRole("button", { name: "Set", exact: true }).click();
  const dining = page.getByRole("listitem").filter({ hasText: /^Dining/ });
  await expect(dining).toContainText("$52.25 of $50.00");

  await page.goto("/");
  await send(page, "What did we spend this month?");
  const card = page.getByRole("region", { name: "Your spending" });
  await expect(card.getByText("$200.45")).toBeVisible();
  await card.getByRole("button", { name: "Show 5 purchases" }).click();
  await expect(card.getByText("Slow Drip")).toBeVisible();
  await expect(
    page.getByText(/You're \$2\.25 over your \$50\.00 a month for dining/),
  ).toBeVisible();

  await page.goto("/settings/spending");
  await bank.getByRole("button", { name: "Remove", exact: true }).click();
  await bank.getByRole("button", { name: "Remove Capital One" }).click();
  await expect(bank).toHaveCount(0);
  await page.getByRole("button", { name: "Remove the keys" }).click();
  await expect(page.getByLabel("Client ID")).toBeVisible();
});
