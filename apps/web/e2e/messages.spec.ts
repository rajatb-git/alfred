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
