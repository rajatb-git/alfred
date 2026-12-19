import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

test("first visit sets a password, chats, and keeps the chat after a reload", async ({ page }) => {
  await signIn(page);

  await send(page, "Hello there");
  await expect(page.getByText("You said: Hello there.")).toBeVisible();

  // The title model names the chat in the sidebar.
  await expect(page.getByText("A quiet evening chat")).toBeVisible();

  await send(page, "Show me some markdown");
  await expect(page.getByRole("table")).toBeVisible();

  await page.reload();
  await expect(composer(page)).toBeVisible();
  await page.getByText("A quiet evening chat").first().click();
  await expect(page.getByText("You said: Hello there.")).toBeVisible();
});

test("a wrong password is refused", async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto("/");
  await page.getByLabel("Password", { exact: true }).fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That password isn't right.")).toBeVisible();
});
