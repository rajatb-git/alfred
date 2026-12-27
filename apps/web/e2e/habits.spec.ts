import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("finds a habit at home, and automates it only when asked", async ({ page }) => {
  await signIn(page);
  await page.evaluate(async () => {
    const body = JSON.stringify({ url: "http://homeassistant.local:8123", token: "good-token" });
    const headers = { "content-type": "application/json" };
    await fetch("/api/home", { method: "PUT", headers, body });
  });
  await page.goto("/settings/habits");
  const look = page.getByLabel("Look for habits at home");
  await look.click();
  await expect(page.getByText(/^You turn on the Coffee Machine around/)).toBeVisible();
  await page.getByRole("button", { name: /^Automate: Turn on the Coffee Machine/ }).click();
  await expect(page.getByRole("heading", { name: "Automated by Alfred" })).toBeVisible();
  await expect(page.getByText(/^You turn on the Coffee Machine around/)).toHaveCount(0);

  await page.getByRole("button", { name: /^Undo: Turn on the Coffee Machine/ }).click();
  await page.getByRole("button", { name: /^Don't offer/ }).click();
  await expect(page.getByText("Nothing stands out yet.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/^You turn on the Coffee Machine around/)).toBeVisible();
  await look.click();
  await expect(look).not.toBeChecked();
  await page.evaluate(() => fetch("/api/home", { method: "DELETE" }));
});
