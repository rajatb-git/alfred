import { expect, test } from "@playwright/test";
import { composer, signIn } from "./helpers";

test("the phone shortcuts and sharing are in the app's manifest", async ({ page }) => {
  const manifest = await (await page.request.get("/manifest.webmanifest")).json();
  expect(manifest.shortcuts.map((shortcut: { url: string }) => shortcut.url)).toEqual([
    "/?talk",
    "/?new",
  ]);
  expect(manifest.share_target).toMatchObject({ action: "/share", method: "POST" });
});

test("opening from a shortcut puts the cursor in the message box", async ({ page }) => {
  await signIn(page);
  await page.goto("/?new");
  await expect(composer(page)).toBeFocused();
  await expect(page).toHaveURL(/\/$/);

  // Talk to Alfred starts listening where the browser can. Where it can't, the box is ready.
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "webkitSpeechRecognition");
    Reflect.deleteProperty(window, "SpeechRecognition");
  });
  await page.goto("/?talk");
  await expect(composer(page)).toBeFocused();
  await expect(page).toHaveURL(/\/$/);
});

test("something shared from another app lands in a new chat's message box", async ({ page }) => {
  await signIn(page);
  // Wait for the service worker, which takes the share as the phone would post it.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect(async () => {
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  }).toPass();
  const landed = await page.evaluate(async () => {
    const form = new FormData();
    form.append("title", "Bread recipe");
    form.append("text", "https://example.com/bread");
    form.append("url", "https://example.com/bread");
    form.append("files", new File(["flour, water, salt"], "shopping.txt", { type: "text/plain" }));
    return (await fetch("/share", { method: "POST", body: form })).url;
  });
  expect(new URL(landed).search).toBe("?share");

  await page.goto("/?share");
  await expect(composer(page)).toHaveValue("Bread recipe\n\nhttps://example.com/bread");
  await expect(page.getByLabel(/Document attachment shopping\.txt$/)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  // Nothing is sent until the owner says so.
  await expect(page.getByText("You said:")).toHaveCount(0);
});
