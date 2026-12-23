import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("a scheduled prompt is added, run now in a new chat, paused and removed", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/schedules");
  await expect(page.getByRole("heading", { name: "Reminders and schedules" })).toBeVisible();

  // Escape on a half-written prompt asks first; an untouched one just closes.
  const add = page.getByRole("button", { name: "Add a scheduled prompt" });
  await add.click();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await add.click();
  await page.getByLabel("Name").fill("Half an idea");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Name")).toHaveValue("Half an idea");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();

  await add.click();
  await page.getByLabel("Name").fill("Morning brief");
  await page.getByLabel("Prompt").fill("Say good morning");
  await page.getByLabel("Repeat").selectOption("weekdays");
  await page.getByLabel("Time").fill("07:30");
  await page.getByLabel("Only notify me when something needs me").click();
  await page.getByRole("button", { name: "Save prompt" }).click();
  await expect(
    page.getByText(
      /^Weekdays at 7:30\sAM, next (today|tomorrow|on \w+) at .+\. Notifies you only when something needs you$/,
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Run Morning brief now" }).click();
  await expect(page.getByRole("heading", { name: "Reminders and schedules" })).toBeHidden();
  await expect(page.locator('[data-role="user"]').getByText("Say good morning")).toBeVisible();
  await expect(page.locator('[data-role="assistant"]').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Morning brief, \w+day, / })).toBeVisible();

  await page.goto("/settings/schedules");
  await expect(page.getByText(/^Last ran just now/)).toBeVisible();
  await page.getByRole("button", { name: "Edit Morning brief" }).click();
  await expect(page.getByLabel("Only notify me when something needs me")).toBeChecked();
  await page.getByLabel("Runs on its schedule").click();
  await page.getByRole("button", { name: "Save prompt" }).click();
  await expect(
    page.getByText(/^Weekdays at 7:30\sAM, paused\. Notifies you only when/),
  ).toBeVisible();

  await page.getByRole("button", { name: "Remove Morning brief" }).click();
  await expect(page.getByText(/^Nothing yet/)).toBeVisible();
});
