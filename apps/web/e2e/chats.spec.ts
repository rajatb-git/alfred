import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test("each chat has its own address, which opens it again", async ({ page }) => {
  await signIn(page);
  await send(page, "Find this chat again by its address");
  await expect(page.getByText("You said: Find this chat again by its address.")).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  const address = page.url();

  await page.getByRole("button", { name: "New chat" }).first().click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto(address);
  await expect(page.getByText("You said: Find this chat again by its address.")).toBeVisible();
});

test("a reply keeps being written through a reload, and shows when it's done", async ({ page }) => {
  await signIn(page);
  await send(page, "A slow answer to come back to");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  await page.reload();

  const notice = page.getByText("Alfred is still writing this reply");
  await expect(notice).toBeVisible();
  await expect(page.getByText("word119")).toBeVisible({ timeout: 20_000 });
  await expect(notice).toHaveCount(0);
});

test("stopping a reply stops it on the server too", async ({ page }) => {
  await signIn(page);
  await send(page, "A slow answer to stop");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await page.getByRole("button", { name: "Stop generating" }).click();
  await expect(async () => {
    expect(await (await page.request.get("/api/chat/running")).json()).toEqual([]);
  }).toPass({ timeout: 5_000 });
});

test("a stopped reply says so, before and after a reload", async ({ page }) => {
  await signIn(page);
  await send(page, "A slow answer to cut short");
  await expect(page.getByText("word3", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Stop generating" }).click();
  const reply = page.locator('[data-role="assistant"]').last();
  await expect(reply.getByText("Stopped", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  await page.reload();
  await expect(reply.getByText("Stopped", { exact: true })).toBeVisible();
  await expect(page.getByText("word119")).toHaveCount(0);
});
