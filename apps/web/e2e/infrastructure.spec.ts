import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("the infrastructure page shows use and storage, and debug mode shows a live panel", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/settings/infrastructure");
  await expect(page.getByRole("heading", { name: "Infrastructure" })).toBeVisible();
  await expect(page.getByRole("meter", { name: "Processor" })).toBeVisible();
  await expect(page.getByRole("meter", { name: "Memory" })).toBeVisible();
  await expect(page.getByRole("meter", { name: "Disk" })).toBeVisible();
  await expect(page.getByText(/^\d+ chats, \d+ messages$/)).toBeVisible();

  await page.getByLabel("Debug mode: show live use in a small panel on every page").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Infrastructure" })).toBeHidden();
  const panel = page.getByRole("complementary", { name: "Live use" });
  await expect(panel.getByText(/^\d+%$/)).toBeVisible();

  // Folded to one line, and back.
  await panel.getByRole("button", { name: "Fold the panel" }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Show live use" }).click();

  await page.reload();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Turn off debug mode" }).click();
  await expect(panel).toBeHidden();
});
