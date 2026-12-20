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

test("a deleted chat can be brought back with Undo, until the page is left", async ({ page }) => {
  await signIn(page);
  await send(page, "Keep this chat after all");
  await expect(page.getByText("You said: Keep this chat after all.")).toBeVisible();
  const chat = page
    .locator('[data-slot="aui_thread-list-item"]')
    .filter({ hasText: "About Keep this" });
  const remove = async () => {
    await chat.hover();
    await chat.getByRole("button", { name: "More options for About Keep this chat" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
  };

  await remove();
  await expect(chat).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(chat).toHaveCount(1);
  // It was open, so it opens again.
  await expect(page.getByText("You said: Keep this chat after all.")).toBeVisible();

  // Leaving the page doesn't keep a chat waiting to be deleted.
  await remove();
  await expect(page.getByText("Chat deleted")).toBeVisible();
  await page.reload();
  await expect(async () => {
    const threads = (await (await page.request.get("/api/threads")).json()) as { title: string }[];
    expect(threads.map((thread) => thread.title)).not.toContain("About Keep this chat");
  }).toPass({ timeout: 3_000 });
  await expect(chat).toHaveCount(0);
});

test("search finds a chat by what was said in it, in the sidebar and the palette", async ({
  page,
}) => {
  await signIn(page);
  await send(page, "Write down the marmalade recipe from grandma");
  await expect(page.getByText(/You said: Write down the marmalade/)).toBeVisible();
  await page.getByRole("button", { name: "New chat" }).first().click();

  // The title is "About Write down the"; the word is only in the messages.
  await page.getByRole("searchbox", { name: "Search chats" }).fill("marmalade");
  const hit = page
    .locator('[data-slot="aui_thread-list-item"]')
    .filter({ hasText: "About Write down" });
  await expect(hit).toHaveCount(1);
  await expect(hit).toContainText("marmalade recipe");
  await page.getByRole("searchbox", { name: "Search chats" }).fill("");

  await page.keyboard.press("Control+K");
  const palette = page.getByRole("dialog", { name: "Search chats and commands" });
  await palette.getByRole("combobox").fill("marmalade");
  await expect(palette.getByRole("option", { name: /About Write down/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/You said: Write down the marmalade/)).toBeVisible();
});
