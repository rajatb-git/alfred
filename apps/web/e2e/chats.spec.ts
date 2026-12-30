import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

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

test("a link to a deleted chat says it's gone, and opens a new one", async ({ page }) => {
  await signIn(page);
  await send(page, "Gone before the link is opened");
  await expect(page.getByText("You said: Gone before the link is opened.")).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  const address = page.url();
  await page.goto("/");
  await page.request.delete(`/api/threads/${address.split("/").at(-1)}`);

  await page.goto(address);
  await expect(page.getByText("That chat isn't there any more")).toHaveCount(1);
  await expect(page).toHaveURL(/\/$/);
  await send(page, "Carry on in a new one");
  await expect(page.getByText("You said: Carry on in a new one.")).toBeVisible();
});

test("opens on a new chat after a while away, and where it was before that", async ({ page }) => {
  await signIn(page);
  await send(page, "Left open when the phone went away");
  await expect(page.getByText("You said: Left open when the phone went away.")).toBeVisible();
  const address = page.url();
  const goAway = (minutes: number) =>
    page.evaluate((ms) => {
      localStorage.setItem("alfred:left-at", `${Date.now() - ms}`);
      document.dispatchEvent(new Event("visibilitychange"));
    }, minutes * 60_000);

  await goAway(5);
  await expect(page).toHaveURL(address);
  await goAway(45);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("region", { name: "What matters today" })).toBeVisible();

  // The phone had closed it, and brings it back with its last address. A link still opens its chat.
  await page.goto(address);
  await expect(page.getByText("You said: Left open when the phone went away.")).toBeVisible();
  await page.addInitScript(() =>
    localStorage.setItem("alfred:left-at", `${Date.now() - 2_700_000}`),
  );
  await page.reload();
  await expect(page).toHaveURL(/\/$/);
  await expect(composer(page)).toBeVisible();
});

test("a reply keeps being written through a reload, and shows when it's done", async ({ page }) => {
  await signIn(page);
  await send(page, "A slow answer to come back to");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  await page.reload();

  const notice = page.getByText("Alfred is still writing this reply");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/\d+ s so far/);
  await expect(page.getByText("word119")).toBeVisible({ timeout: 20_000 });
  await expect(notice).toHaveCount(0);
});

test("after a reload mid-reply: the words keep coming, waiting messages come back, and the shortcut stops it", async ({
  page,
}) => {
  await signIn(page);
  await send(page, "A slow answer to watch after a reload");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await send(page, "And a follow-up for later");
  await expect(page.getByRole("list", { name: "Waiting to send" })).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  await page.reload();

  // The reply shows as it's written, with no actions under it until it's done.
  const notice = page.getByText("Alfred is still writing this reply");
  await expect(notice).toBeVisible();
  await expect(page.getByText(/word2\d/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy reply" })).toHaveCount(0);
  // The waiting message still waits; stopping the reply puts it back in the box.
  await expect(page.getByRole("list", { name: "Waiting to send" })).toHaveText(
    "And a follow-up for later",
  );
  await expect(composer(page)).toHaveValue("");

  await page.keyboard.press("Control+.");
  await expect(notice).toHaveCount(0);
  await expect(composer(page)).toHaveValue("And a follow-up for later");
  await expect(
    page.locator('[data-role="assistant"]').last().getByText("Stopped", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("word119")).toHaveCount(0);
});

test("a message waiting through a reload sends once the reply is done", async ({ page }) => {
  await signIn(page);
  await send(page, "A slow answer to queue behind");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await send(page, "The waiting follow-up");
  await expect(page.getByRole("list", { name: "Waiting to send" })).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[^/]+$/);
  await page.reload();

  await expect(page.getByText("Sends when this reply is done:")).toBeVisible();
  await expect(page.getByText("You said: The waiting follow-up.")).toBeVisible({
    timeout: 20_000,
  });
  await expect(composer(page)).toHaveValue("");
});

test("a reply stopped before its first word looks the same after a reload", async ({ page }) => {
  await signIn(page);
  await send(page, "take your time over this one");
  const reply = page.locator('[data-role="assistant"]').last();
  // The server's reply has begun once it has the server's id. Stopped any sooner, the message goes
  // back in the message box instead.
  await expect(reply).toHaveAttribute("data-message-id", /^[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Stop generating" }).click();
  await expect(reply.getByText("Stopped", { exact: true })).toBeVisible();
  const before = await reply.innerText();
  await page.reload();
  await expect(reply.getByText("Stopped", { exact: true })).toBeVisible();
  expect(await reply.innerText()).toBe(before);

  // Nothing to copy, but it can be tried again.
  await expect(reply.getByRole("button", { name: "Copy reply" })).toHaveCount(0);
  await reply.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Sorry to keep you waiting. Here I am.")).toBeVisible();
});

test("the Think switch stays as it was after a reload", async ({ page }) => {
  await signIn(page);
  const think = page.getByRole("button", { name: "Think before answering" });
  const was = await think.getAttribute("aria-pressed");
  await think.click();
  await page.reload();
  await expect(think).not.toHaveAttribute("aria-pressed", was ?? "");
  await think.click();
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
  // Focus lands on Undo, so Enter brings the chat back.
  await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();
  await page.keyboard.press("Enter");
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

test("a chat brought back with Undo goes back to its place in the list", async ({ page }) => {
  await signIn(page);
  // Names of their own, as Alfred titles a second chat of the same name differently.
  const tag = String(Date.now()).slice(-6);
  await send(page, `Older ${tag} chat to bring back`);
  await expect(page.getByText(`You said: Older ${tag} chat to bring back.`)).toBeVisible();
  await page.getByRole("button", { name: "New chat" }).first().click();
  await send(page, `Newer ${tag} chat on top`);
  await expect(page.getByText(`You said: Newer ${tag} chat on top.`)).toBeVisible();
  const items = page.locator('[data-slot="aui_thread-list-item"]');
  const older = items.filter({ hasText: `About Older ${tag} chat` });
  await expect(items.first()).toContainText(`About Newer ${tag} chat`);

  // Deleted while open, so Undo opens it again too.
  await older.click();
  await expect(page.getByText(`You said: Older ${tag} chat to bring back.`)).toBeVisible();
  await older.hover();
  await older
    .getByRole("button", { name: new RegExp(`^More options for About Older ${tag} chat`) })
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(older).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(older).toHaveCount(1);
  await expect(items.first()).toContainText(`About Newer ${tag} chat`);
  await expect(items.nth(1)).toContainText(`About Older ${tag} chat`);
  await expect(page.getByText(`You said: Older ${tag} chat to bring back.`)).toBeVisible();
  await page.reload();
  await expect(items.first()).toContainText(`About Newer ${tag} chat`);
});

test("an archived chat can be brought back, with Undo or from the archived list", async ({
  page,
}) => {
  await signIn(page);
  await send(page, "Tuck this chat away");
  await expect(page.getByText("You said: Tuck this chat away.")).toBeVisible();
  const items = page.locator('[data-slot="aui_thread-list-item"]');
  const chat = items.filter({ hasText: "About Tuck this chat" });
  const archive = async () => {
    // The list settles after an Undo, which can close a menu opened at that moment.
    await expect(async () => {
      await chat.hover();
      await chat.getByRole("button", { name: /^More options for About Tuck this/ }).click();
      await page.getByRole("menuitem", { name: "Archive" }).click({ timeout: 2000 });
    }).toPass({ timeout: 15_000 });
    await expect(chat).toHaveCount(0);
  };

  await archive();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(chat).toHaveCount(1);

  await archive();
  await page.getByText(/^Archived chats \(\d+\)$/).click();
  await page.getByRole("button", { name: "Restore About Tuck this chat" }).click();
  await expect(chat).toHaveCount(1);
  await page.reload();
  await expect(chat).toHaveCount(1);
});

test("search finds a chat by what was said in it, in the sidebar and the palette", async ({
  page,
}) => {
  await signIn(page);
  // In the chat itself, as the search quotes the same words in the sidebar.
  const said = page.getByRole("main").getByText(/You said: Write down the marmalade/);
  await send(page, "Write down the marmalade recipe from grandma");
  await expect(said).toBeVisible();
  await page.getByRole("button", { name: "New chat" }).first().click();

  // The title is "About Write down the"; the word is only in the messages.
  await page.getByRole("searchbox", { name: "Search chats" }).fill("marmalade");
  const hit = page
    .locator('[data-slot="aui_thread-list-item"]')
    .filter({ hasText: "About Write down" });
  await expect(hit).toHaveCount(1);
  await expect(hit).toContainText("marmalade recipe");
  // One match, so Enter opens it.
  await page.getByRole("searchbox", { name: "Search chats" }).press("Enter");
  await expect(said).toBeVisible();
  await page.getByRole("searchbox", { name: "Search chats" }).fill("");
  await page.getByRole("button", { name: "New chat" }).first().click();

  await page.keyboard.press("Control+K");
  const palette = page.getByRole("dialog", { name: "Search chats and commands" });
  await palette.getByRole("combobox").fill("marmalade");
  await expect(palette.getByRole("option", { name: /About Write down/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(said).toBeVisible();
});

test("a chat is exported as a document with the details to debug it", async ({ page }) => {
  await signIn(page);
  await send(page, "Bake the sourdough export");
  await expect(page.getByText("You said: Bake the sourdough export.")).toBeVisible();
  const chat = page
    .locator('[data-slot="aui_thread-list-item"]')
    .filter({ hasText: "About Bake the" });
  await chat.hover();
  await chat.getByRole("button", { name: /^More options for About Bake the/ }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export for debugging" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^alfred-about-bake-the.*\.md$/);
  const text = readFileSync(await file.path(), "utf8");
  expect(text).toContain("You said: Bake the sourdough export.");
  expect(text).toMatch(/- Model fake-model:latest, Think off/);
  expect(text).toMatch(/- Tools on: .*web/);
  expect(text).toContain("- Ended because: stop");
  // The page stays where it was.
  await expect(page.getByText("You said: Bake the sourdough export.")).toBeVisible();
});
