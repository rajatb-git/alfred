import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

// The fake mail has a radio subscription that went up, a power bill due in three days, and a scam
// about the first.

test("finds bills and subscriptions in the mail, and says what's due", async ({ page }) => {
  await signIn(page);
  await page.evaluate(async () => {
    const accounts: unknown[] = await (await fetch("/api/google/accounts")).json();
    if (accounts.length) return;
    const { url } = await (await fetch("/api/google/connect")).json();
    await fetch(url);
  });
  await page.goto("/settings/bills");
  const find = page.getByRole("switch", { name: "Find my bills and subscriptions in my email" });
  await find.click();
  const row = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  await expect(row("Lakeshore Power, account ending 7719")).toContainText(
    /£142\.36 due .* \(in 3 days\)/,
  );
  await expect(row("Fernhill Radio")).toContainText(/£11\.99 every month, .* up from £9\.99/);
  await expect(page.getByText("£11.99 a month for 1 subscription")).toBeVisible();

  await page.getByRole("button", { name: "Mark Lakeshore Power as paid" }).click();
  await expect(row("Lakeshore Power")).toContainText("£142.36 paid");
  await expect(page.getByText("Marked Lakeshore Power as paid.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Lakeshore Power")).toContainText(/£142\.36 due .* \(in 3 days\)/);
  await page.getByRole("button", { name: "Mark Lakeshore Power as paid" }).click();
  await expect(row("Lakeshore Power")).toContainText("£142.36 paid");
  await page.getByRole("button", { name: "Remove Fernhill Radio" }).click();
  await expect(row("Fernhill Radio")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Fernhill Radio")).toHaveCount(1);

  // What he read wrongly goes off the list, and stays where it can be undone or put right.
  await page.getByRole("button", { name: "That's wrong: Fernhill Radio" }).click();
  await expect(page.getByRole("heading", { name: "What you said was wrong" })).toBeVisible();
  await expect(page.getByText(/^Alfred read: Fernhill Radio\. £11\.99/)).toBeVisible();
  await expect(page.getByText("No subscriptions in your email.")).toBeVisible();
  await page.getByRole("button", { name: "Only part was wrong" }).click();
  await page.getByLabel("What's wrong with it").fill("It's my radio subscription");
  await page.getByRole("button", { name: "Read it again" }).click();
  await expect(page.getByText("You said: It's my radio subscription")).toBeVisible();
  await expect(page.getByRole("link", { name: "Fernhill Radio" })).toBeVisible();
  await page.getByRole("button", { name: "Forget this" }).click();
  await expect(page.getByRole("heading", { name: "What you said was wrong" })).toHaveCount(0);

  await page.goto("/");
  await send(page, "What bills are due?");
  const card = page.getByRole("region", { name: "Your bills" });
  await expect(card.getByText(/£11\.99 every month/)).toBeVisible();

  await page.goto("/settings/bills");
  await find.click();
  await expect(find).not.toBeChecked();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the button for what he read wrongly says so, and the rows fit", async ({ page }) => {
    await signIn(page);
    // The bills that the test before this one found.
    await page.goto("/settings/bills");
    const wrong = page.getByRole("button", { name: "That's wrong: Fernhill Radio" });
    await expect(wrong.getByText("Wrong", { exact: true })).toBeVisible();
    await expect(wrong).toBeInViewport({ ratio: 1 });
  });
});
