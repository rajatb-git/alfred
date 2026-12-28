import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test.use({
  userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140.0 Mobile Safari/537.36",
});

test("says when a newer version of the app is ready", async ({ page }) => {
  await signIn(page);
  // Only GitHub knows of one, and the tests don't ask it.
  await page.route("**/api/phone-key", (route) => {
    const usedAt = "2026-12-28T18:00:00Z";
    return route.fulfill({ json: { createdAt: usedAt, usedAt, newVersion: "1.18" } });
  });
  await page.goto("/settings/connections");
  await expect(page.getByText("Version 1.18 of the app is ready")).toBeVisible();
  await page.getByRole("button", { name: /^Alfred on your phone/ }).click();
  await expect(page.getByText(/^Version 1\.18 is ready\. On your phone, press Get/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Get the app" })).toBeVisible();
});

test("connects the Android app with a link only it can open, and disconnects it", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/settings/connections");
  await page.getByRole("button", { name: /^Alfred on your phone/ }).click();
  await expect(page.getByRole("link", { name: "Get the app" })).toHaveAttribute(
    "href",
    /releases\/latest\/download\/alfred\.apk$/,
  );
  await page.getByRole("button", { name: "Connect a phone" }).click();
  const link = await page.getByRole("link", { name: "Finish in the app" }).getAttribute("href");
  expect(link).toMatch(/^intent:\/\/connect\?.*#Intent;scheme=alfred;package=home\.alfred\./);

  // The key in it lets the phone talk to Alfred, until it's disconnected.
  const key = new URLSearchParams(link!.split("?")[1]!.split("#")[0]).get("key");
  const headers = { authorization: `Bearer ${key}` };
  await expect(page.getByText("Waiting for the phone to connect")).toBeVisible();
  expect((await page.request.get("/api/voice/check", { headers })).status()).toBe(204);
  await expect(page.getByText("A phone is connected")).toBeVisible();
  await expect(page.getByRole("link", { name: "Finish in the app" })).toHaveCount(0);
  // A new link would cut that phone off, so it asks first.
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toMatch(/stops working/);
    return dialog.dismiss();
  });
  await page.getByRole("button", { name: "Connect a phone" }).click();
  expect((await page.request.get("/api/voice/check", { headers })).status()).toBe(204);

  // What's said on the phone has a fold of its own, out of the way of the chats.
  const said = await page.request.post("/api/voice/turn", {
    headers,
    data: { text: "good evening", conversationId: "01JPHONE", timezone: "America/Chicago" },
  });
  expect(said.status()).toBe(200);
  await page.getByRole("button", { name: "Disconnect the phone" }).click();
  await expect(page.getByText("Make him your Android phone's assistant")).toBeVisible();
  expect((await page.request.get("/api/voice/check", { headers })).status()).toBe(401);

  // A chat of their own first, as the search box comes with it.
  await page.goto("/");
  await send(page, "Tell me about lighthouses");
  await expect(page.getByText(/You said: Tell me about lighthouses/)).toBeVisible();
  await page.goto("/");
  const voice = page.getByRole("list", { name: "Voice chats" });
  const chat = voice.getByRole("button", { name: /^good evening/ });
  await page.getByLabel("Search chats", { exact: true }).fill("evening");
  await expect(chat).toBeVisible();
  await expect(page.getByText("No chats mention that")).toHaveCount(0);
  await page.getByLabel("Search chats", { exact: true }).fill("");
  await expect(chat).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("Find a chat, a model or a setting").fill("evening");
  await expect(page.getByRole("option", { name: /Voice: good evening/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByText(/^Voice chats \(/).click();
  // Looking at one leaves it in the fold.
  await chat.click();
  await expect(page.getByText("good evening", { exact: true }).first()).toBeVisible();
  await expect(chat).toBeVisible();
  await page.getByRole("button", { name: "Delete all voice chats" }).click();
  await page.getByRole("button", { name: "Keep them" }).click();
  await expect(chat).toBeVisible();
  await page.getByRole("button", { name: "Delete all voice chats" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText(/^Voice chats \(/)).toHaveCount(0);
});
