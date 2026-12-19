import { expect, type Page } from "@playwright/test";

export const PASSWORD = "correct horse battery";

/** Sets the password on a fresh install, or signs in on a later visit. */
export async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  const setup = page.getByRole("button", { name: "Set password" });
  const signInButton = page.getByRole("button", { name: "Sign in" });
  await expect(setup.or(signInButton)).toBeVisible();
  if (await setup.isVisible()) {
    await page.getByLabel("Setup code").fill("E2E-SETUP-CODE");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Confirm password").fill(PASSWORD);
    await setup.click();
  } else {
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await signInButton.click();
  }
  await expect(composer(page)).toBeVisible();
}

export const composer = (page: Page) => page.getByRole("textbox", { name: /message/i }).first();

export async function send(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await composer(page).press("Enter");
}
