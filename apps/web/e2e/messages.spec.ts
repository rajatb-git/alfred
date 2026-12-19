import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test("a finished reply shows its model and pace, with the counts on hover", async ({ page }) => {
  await signIn(page);
  await send(page, "Time this reply please");
  const timing = page.getByRole("button", { name: /^Fake Model, \d+(\.\d)?s/ });
  await expect(timing).toBeVisible();
  await timing.hover();
  await expect(page.getByText("Wrote")).toBeVisible();
  await expect(page.getByText(/\d+ tokens/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Read aloud" })).toBeVisible();
});

test("code in a reply is coloured, and maths is typeset", async ({ page }) => {
  await signIn(page);
  await send(page, "Show me some markdown please");
  const reply = page.locator('[data-role="assistant"]').last();
  const code = reply.locator("pre.shiki");
  await expect(code).toContainText("const greet");
  // Shiki colours each token with its own span.
  expect(await code.locator("span[style*='color']").count()).toBeGreaterThan(3);
  await expect(reply.locator(".katex")).toBeVisible();
  await expect(reply.getByText("\\(")).toHaveCount(0);
});
