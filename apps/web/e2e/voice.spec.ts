import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("a voice key for Home Assistant is made, shown once, and removed", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/connections");
  const section = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Voice assistant" }) });
  await section.getByRole("button", { name: /^Voice assistant/ }).click();
  await section.getByRole("button", { name: /^Make a (new )?key$/ }).click();
  const key = (await section.getByText(/^alfred_/).textContent())?.trim() ?? "";
  expect(key).toMatch(/^alfred_[\w-]{40,}$/);
  await expect(section.getByText("Copy it now; Alfred won't show it again.")).toBeVisible();

  const check = () =>
    page.request.get("/api/voice/check", { headers: { authorization: `Bearer ${key}` } });
  expect((await check()).status()).toBe(204);

  // After a reload the key is gone from the page; only when it was made is shown.
  await page.reload();
  await section.getByRole("button", { name: /^Voice assistant/ }).click();
  await expect(section.getByText(/^alfred_/)).toHaveCount(0);
  await expect(section.getByText(/^A key made on /)).toBeVisible();

  await section.getByRole("button", { name: "Remove the key" }).click();
  await expect(section.getByRole("button", { name: "Make a key" })).toBeVisible();
  expect((await check()).status()).toBe(401);
});
