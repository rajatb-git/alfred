import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test.use({
  userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 7) Chrome/140.0 Mobile Safari/537.36",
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
  await page.getByRole("button", { name: "Connect this phone" }).click();
  const link = await page.getByRole("link", { name: "Finish in the app" }).getAttribute("href");
  expect(link).toMatch(/^intent:\/\/connect\?.*#Intent;scheme=alfred;package=home\.alfred\./);

  // The key in it lets the phone talk to Alfred, until it's disconnected.
  const key = new URLSearchParams(link!.split("?")[1]!.split("#")[0]).get("key");
  const headers = { authorization: `Bearer ${key}` };
  await expect(page.getByText("Waiting for the phone to connect")).toBeVisible();
  expect((await page.request.get("/api/voice/check", { headers })).status()).toBe(204);
  await expect(page.getByText("A phone is connected")).toBeVisible();

  // What's said on the phone has a fold of its own, out of the way of the chats.
  const said = await page.request.post("/api/voice/turn", {
    headers,
    data: { text: "good evening", conversationId: "01JPHONE", timezone: "America/Chicago" },
  });
  expect(said.status()).toBe(200);
  await page.getByRole("button", { name: "Disconnect the phone" }).click();
  await expect(page.getByRole("button", { name: "Connect this phone" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Finish in the app" })).toHaveCount(0);
  expect((await page.request.get("/api/voice/check", { headers })).status()).toBe(401);

  await page.goto("/");
  await page.getByText(/^Voice chats \(/).click();
  const voice = page.getByRole("list", { name: "Voice chats" });
  await voice.getByRole("button", { name: "Voice: good evening", exact: true }).click();
  await expect(page.getByText("good evening", { exact: true })).toBeVisible();
});
