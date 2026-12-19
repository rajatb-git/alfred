import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("settings pages: models, memory, appearance, sign-in and about", async ({ page }) => {
  await signIn(page);
  await page.keyboard.press("Control+,");
  const pages = page.getByRole("navigation", { name: "Settings pages" });
  await expect(pages.getByRole("button", { name: "Google accounts" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Models: the fake model is installed and is where new chats start.
  await pages.getByRole("button", { name: "Models" }).click();
  await expect(page).toHaveURL(/\/settings\/models$/);
  await expect(page.getByText("Ollama is answering at")).toBeVisible();
  await expect(page.getByText("New chats use this")).toBeVisible();

  // Memory: add a fact, change it, forget it, and bring it back.
  await pages.getByRole("button", { name: "Memory" }).click();
  await page.getByLabel("Something for Alfred to remember").fill("My sister is called Maya");
  await page.getByRole("button", { name: "Remember" }).click();
  await expect(page.getByText("My sister is called Maya")).toBeVisible();
  await page.getByRole("button", { name: "Change “My sister is called Maya”" }).click();
  await page.getByLabel("Change this memory").fill("My sister Maya lives in Leeds");
  await page.getByRole("button", { name: "Save" }).click();
  // The settings panel only: the "Forgotten" toast repeats the fact.
  const fact = page.getByRole("dialog").getByText("My sister Maya lives in Leeds", { exact: true });
  await expect(fact).toBeVisible();
  await page.getByRole("button", { name: "Forget “My sister Maya lives in Leeds”" }).click();
  await expect(fact).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(fact).toBeVisible();

  // Appearance: the light theme takes effect at once.
  await pages.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: /^Light/ }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("radio", { name: /^Dark/ }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  // Sign-in: this browser is listed.
  await pages.getByRole("button", { name: "Sign-in" }).click();
  await expect(page.getByText("This browser")).toBeVisible();
  await expect(page.getByLabel("Current password")).toBeVisible();

  // About: the version and the shortcuts.
  await pages.getByRole("button", { name: "About" }).click();
  await expect(page.getByText("Version")).toBeVisible();
  await expect(page.getByText("Search chats and commands")).toBeVisible();
});
