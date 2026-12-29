import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test("sets reminders from a chat and in Settings, and removes them", async ({ page }) => {
  await signIn(page);
  await send(page, "Remind me to water the plants every week");
  // No device gets notifications in the tests, so the card says that nobody would hear it.
  await expect(page.getByText(/water the plants, .*Jun 1.*, then every week/)).toContainText(
    "No phone or browser gets Alfred's notifications yet",
  );

  await page.goto("/settings/schedules");
  const list = page.getByRole("listitem");
  await expect(list.filter({ hasText: "water the plants" })).toContainText("then every week");
  // From the keyboard, the form has the focus, and Escape puts the form away rather than Settings.
  const add = page.getByRole("button", { name: "Add a reminder" });
  await add.press("Enter");
  await expect(page.getByLabel("Remind me to")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await add.click();
  await page.getByLabel("Remind me to").fill("Call the dentist");
  await page.getByLabel("When").fill("2020-01-01T09:00");
  await page.getByRole("button", { name: "Set reminder" }).click();
  await expect(page.getByText("That time has passed. Pick a later one.")).toBeVisible();
  await page.getByLabel("When").fill("2031-01-01T09:00");
  await page.getByRole("button", { name: "Set reminder" }).click();
  await expect(list.filter({ hasText: "Call the dentist" })).toContainText("2031");
  // It can be changed, to certain days too, and one taken off by mistake comes back.
  const change = page.getByRole("button", { name: "Change the reminder “Call the dentist”" });
  await change.press("Enter");
  await page.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await change.click();
  await page.getByLabel("How often").first().selectOption("On certain days");
  await page.getByText("Mon", { exact: true }).click();
  await page.getByText("Fri", { exact: true }).click();
  await page.getByRole("button", { name: "Save" }).click();
  // The message with the Undo names it too, so the row is known by its days.
  const dentist = list.filter({ hasText: "then every Monday and Friday" });
  await expect(dentist).toContainText("Call the dentist");
  await page.getByRole("button", { name: "Remove the reminder “Call the dentist”" }).click();
  await expect(dentist).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(dentist).toContainText("Call the dentist");
  for (const text of ["water the plants", "Call the dentist"]) {
    const remove = page.getByRole("button", { name: `Remove the reminder “${text}”` });
    await remove.click();
    await expect(remove).toHaveCount(0);
  }
});

test("keeps a product's upkeep, from its manual and from a chat", async ({ page }) => {
  await signIn(page);
  await send(page, "Save the manual for my Lumo EM500");
  await expect(page.getByText(/It asks for: Descale, every 3 months \(page 4\)/)).toBeVisible();
  await send(page, "Descale it every 3 months please");
  await expect(page.getByText(/Lumo EM500: Descale, every 3 months\. Next due/)).toBeVisible();
  await send(page, "I just descaled it");
  await expect(page.getByText(/Lumo EM500: Descale, every 3 months\. Next due/)).toHaveCount(2);

  await page.goto("/settings/manuals");
  await page.getByRole("button", { name: "Upkeep of Espresso machine" }).click();
  await expect(page.getByText(/^Due .*, last done /)).toBeVisible();
  await page.getByLabel("Warranty until").fill("2031-06-03");
  await page.getByLabel("Something else to do").fill("Change the water filter");
  await page.getByLabel("Last done (optional)").fill("2020-01-01");
  await page.getByRole("button", { name: "Add upkeep" }).click();
  await expect(page.getByText(/^Was due /)).toBeVisible();
  await expect(page.getByText(/warranty until .*2031/)).toBeVisible();
  await page.getByRole("button", { name: "Done: Change the water filter" }).click();
  await expect(page.getByText(/^Was due /)).toHaveCount(0);
  await page.getByRole("button", { name: "See what the manual asks for" }).click();
  await expect(page.getByText(/Nothing more in the manual/)).toBeVisible();

  await page.getByRole("button", { name: "Delete Lumo EM500" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("None yet.")).toBeVisible();
});
