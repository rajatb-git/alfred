import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

test("the palette finds a chat, switches theme, and the shortcuts work", async ({ page }) => {
  await signIn(page);
  await send(page, "Tell me about lighthouses");
  await expect(page.getByText(/You said: Tell me about lighthouses/)).toBeVisible();
  // The fake model titles a chat from its first words.
  await expect(
    page.getByRole("button", { name: "About Tell me about", exact: true }),
  ).toBeVisible();

  // New chat from the keyboard, then find the old one again by its title.
  await page.keyboard.press("Control+Shift+O");
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ }),
  ).toBeVisible();
  await page.keyboard.press("Control+K");
  const palette = page.getByRole("dialog", { name: "Search chats and commands" });
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox").fill("tell me about");
  // The search answers after the typing; Enter before then has nothing to pick.
  await expect(palette.getByRole("option", { name: /About Tell me about/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.getByText(/You said: Tell me about lighthouses/)).toBeVisible();

  // Theme from the palette.
  const dark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
  const wasDark = await dark();
  await page.keyboard.press("Control+K");
  await palette.getByRole("combobox").fill("theme");
  await page.keyboard.press("Enter");
  await expect.poll(dark).toBe(!wasDark);

  // Every Settings page can be found by name.
  await page.keyboard.press("Control+K");
  await palette.getByRole("combobox").fill("schedul");
  await palette.getByRole("option", { name: "Reminders and schedules" }).click();
  await expect(page.getByRole("heading", { name: "Reminders and schedules" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Fold the chat list away and back; jump to the message box.
  await page.keyboard.press("Control+B");
  await expect(page.getByRole("button", { name: "Show chats" })).toBeVisible();
  await page.keyboard.press("Control+B");
  await expect(page.getByRole("button", { name: "Show chats" })).toBeHidden();
  await page.getByRole("button", { name: "Settings" }).focus();
  await page.keyboard.press("Control+/");
  await expect(composer(page)).toBeFocused();
});
