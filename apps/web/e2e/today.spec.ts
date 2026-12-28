import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

test("finds return dates, tax forms and unanswered email, and puts them on the day's page", async ({
  page,
}) => {
  await signIn(page);
  await page.evaluate(async () => {
    const accounts: unknown[] = await (await fetch("/api/google/accounts")).json();
    if (accounts.length) return;
    const { url } = await (await fetch("/api/google/connect")).json();
    await fetch(url);
  });

  await page.goto("/settings/returns");
  await page.getByLabel("Find return dates in my email").click();
  const jacket = page.getByRole("listitem").filter({ hasText: "Waxed jacket" });
  await expect(jacket).toContainText("in 2 days");
  await expect(jacket).toContainText("£120.00");

  // Sent back by mistake, and put back.
  await jacket.getByRole("button", { name: "I sent back Waxed jacket" }).click();
  await expect(jacket).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(jacket).toBeVisible();

  await page.goto("/settings/tax");
  await page.getByLabel("Find my tax forms in my email").click();
  await expect(page.getByText("Harbour Brokerage, 1099-DIV, 1099-INT")).toBeVisible();
  await page.getByRole("button", { name: "Add a form you expect" }).click();
  await page.getByLabel("Who else sends you one").fill("Lumen Studio");
  await page.getByLabel("Form, if you know it").fill("w-2");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Still to come: Lumen Studio.")).toBeVisible();
  await page.getByRole("button", { name: "I have the form from Lumen Studio" }).click();
  await expect(page.getByText(/^Every tax form on the list/)).toBeVisible();
  await page.getByRole("button", { name: "Take Lumen Studio off the list" }).click();
  await expect(page.getByText("Lumen Studio, W-2")).toHaveCount(0);

  // Opened over the day's page, so writing an answer has to bring the chat back.
  await page.goto("/today");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Unanswered email" }).click();
  await page.getByLabel("Find email that needs an answer").click();
  const shed = page.getByRole("listitem").filter({ hasText: "The garden shed" });
  await expect(shed).toContainText("Rosa Bell wrote");
  await shed.getByRole("button", { name: /^Write to Rosa/ }).click();
  await expect(composer(page)).toBeVisible();
  await expect(composer(page)).toHaveValue(/^Write an answer to Rosa Bell about "The garden shed"/);
  await composer(page).fill("");

  await send(page, "What can I still return?");
  await expect(page.getByRole("region", { name: "What can still go back" })).toContainText(
    "Waxed jacket from Oak & Ember",
  );

  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole("heading", { name: "Last days to return" })).toBeVisible();
  // A line opens its page over this one, which shows what changed there once that's closed.
  const returnLine = page.getByRole("link", { name: /Waxed jacket/ });
  await returnLine.click();
  await jacket.getByRole("button", { name: "I sent back Waxed jacket" }).click();
  await expect(jacket).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/today$/);
  await expect(returnLine).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Calendar" })).toBeVisible();
  await expect(page.getByText(/Rosa Bell wrote/)).toBeVisible();
  await page.getByLabel("Notify me of this every day at").click();
  await page.getByLabel("Time of the brief").fill("06:30");
  await page.getByLabel("Time of the brief").blur();
  await page.reload();
  await expect(page.getByLabel("Time of the brief")).toHaveValue("06:30");
  await expect(page.getByLabel("Notify me of this every day at")).toBeChecked();
  await page.getByLabel("Notify me of this every day at").click();
  await expect(page.getByLabel("Notify me of this every day at")).not.toBeChecked();
  await page.getByLabel(/^Tell me of birthdays/).click();
  await expect(page.getByLabel(/^Tell me of birthdays/)).toBeChecked();
  await page.getByLabel(/^Tell me of birthdays/).click();
  await expect(page.getByLabel(/^Tell me of birthdays/)).not.toBeChecked();
  await page.getByRole("button", { name: "Your week in money" }).click();
  await expect(page).toHaveURL(/\/money$/);
  await expect(page.getByRole("heading", { name: "Your week in money" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bills this week" })).toBeVisible();
  const sundays = page.getByLabel("Notify me of this every Sunday at 9 in the morning");
  await sundays.click();
  await expect(sundays).toBeChecked();
  await page.reload();
  await expect(sundays).toBeChecked();
  await sundays.click();
  await expect(sundays).not.toBeChecked();
  await page.getByRole("button", { name: "Back to the chat" }).click();
  await expect(composer(page)).toBeVisible();

  // Other tests share this server.
  for (const [path, label] of [
    ["returns", "Find return dates in my email"],
    ["tax", "Find my tax forms in my email"],
    ["replies", "Find email that needs an answer"],
  ]) {
    await page.goto(`/settings/${path}`);
    await page.getByLabel(label!).click();
    await expect(page.getByLabel(label!)).not.toBeChecked();
  }
});
