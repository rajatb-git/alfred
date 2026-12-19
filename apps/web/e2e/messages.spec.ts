import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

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

test("messages sent while Alfred answers wait their turn, and can be taken back", async ({
  page,
}) => {
  await signIn(page);
  await send(page, "Give me a slow answer");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await send(page, "Then this one");
  await send(page, "Never mind this");
  const waiting = page.getByRole("list", { name: "Waiting to send" });
  await expect(waiting.getByRole("listitem")).toHaveCount(2);
  await waiting
    .getByRole("listitem")
    .filter({ hasText: "Never mind this" })
    .getByRole("button", { name: "Take it back" })
    .click();
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  // Taken back into the box, to change or send again.
  await expect(composer(page)).toHaveValue("Never mind this");

  await expect(page.getByText("You said: Then this one.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("word119")).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(page.getByText("You said: Never mind this.")).toHaveCount(0);
});

test("after a stop, waiting messages hold until the next one is sent", async ({ page }) => {
  await signIn(page);
  await send(page, "Another slow answer");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await send(page, "Then the weather");
  await page.getByRole("button", { name: "Stop generating" }).click();
  await expect(page.getByText("You stopped the answer, so these wait.")).toBeVisible();
  await expect(page.getByText("You said: Then the weather.")).toHaveCount(0);

  await send(page, "And the news");
  await expect(page.getByText("You said: Then the weather.")).toBeVisible();
  await expect(page.getByText("You said: And the news.")).toBeVisible();
  // The slow answer stopped part way.
  await expect(page.getByText("word119")).toHaveCount(0);
});
