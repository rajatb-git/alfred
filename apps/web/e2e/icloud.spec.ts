import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("connects iCloud Mail with an app-specific password, and removes it", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/accounts");
  await page.getByRole("button", { name: "Connect iCloud Mail" }).click();
  await page.getByLabel("iCloud address").fill("alex@icloud.com");
  await page.getByLabel("App-specific password").fill("my-apple-password");
  await page.getByRole("button", { name: "Connect iCloud Mail" }).click();
  await expect(page.getByRole("alert")).toContainText("app-specific password");
  await page.getByLabel("App-specific password").fill("good-pass-word");
  await page.getByRole("button", { name: "Connect iCloud Mail" }).click();
  await expect(page.getByText("alex@icloud.com")).toBeVisible();
  await expect(page.getByLabel("App-specific password")).toHaveCount(0);

  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByRole("button", { name: "Remove iCloud Mail" }).click();
  await expect(page.getByRole("button", { name: "Connect iCloud Mail" })).toBeVisible();
});
