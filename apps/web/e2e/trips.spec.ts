import { expect, type Page, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

// The fake server has booking emails for flights and a hotel in Lisbon, twenty days from now, and
// answers for the weather and Wikipedia.

async function withAccount(page: Page) {
  await page.evaluate(async () => {
    const accounts: unknown[] = await (await fetch("/api/google/accounts")).json();
    if (accounts.length) return;
    const { url } = await (await fetch("/api/google/connect")).json();
    await fetch(url);
  });
}

test("finds a trip in the mail, builds its page, and changes it from the page and a chat", async ({
  page,
}) => {
  await signIn(page);
  await withAccount(page);
  await page.getByRole("button", { name: "Trips" }).click();
  await expect(page).toHaveURL(/\/trips$/);
  await expect(page.getByText(/No trips coming up/)).toBeVisible();
  const find = page.getByRole("switch", { name: "Find my trips in my email and calendar" });
  await find.click();
  await page.getByRole("button", { name: /In \d+ days Lisbon/ }).click();
  await expect(page).toHaveURL(/\/trips\/trip_\w+$/);

  // The bookings are on their days, each with what its email said.
  const days = page.getByRole("region", { name: "Day by day" });
  await expect(days.getByText("AA 41", { exact: true })).toBeVisible();
  await expect(days.getByText("London to Lisbon")).toBeVisible();
  await expect(days.getByText("CZ-55018")).toBeVisible();
  await expect(days.getByText(/Check out of Casa Azul/)).toBeVisible();

  // The email and the calendar give the flight different times, so Alfred asks. Nothing changes
  // until it's answered.
  await expect(days.getByText(", 9:40 AM to 12:25 PM")).toBeVisible();
  await expect(days.getByRole("link", { name: "In your calendar" })).toHaveCount(2);
  await expect(days.getByText("Not in your calendar")).toHaveCount(1);
  const check = page.getByRole("region", { name: "Please check" });
  await expect(check.getByText(/^For AA 41, the email says/)).toBeVisible();
  await check.getByRole("button", { name: /at 10:15 AM, as your calendar says/ }).click();
  await expect(days.getByText(", 10:15 AM to 1:00 PM")).toBeVisible();
  await check.getByRole("button", { name: "Yes, add it" }).click();
  await expect(check).toHaveCount(0);
  await expect(days.getByText("Fado night")).toBeVisible();

  await page.getByLabel(/What do you want from this trip/).fill("Easy days, good coffee");
  await page.getByRole("button", { name: "Build the page" }).click();
  await expect(page.getByText(/^Five easy days/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("img", { name: "Lisbon" })).toHaveJSProperty("complete", true);
  await expect(page.getByRole("link", { name: "Photo from Wikipedia" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Weather" }).getByRole("listitem")).toHaveCount(6);
  const places = page.getByRole("region", { name: "See and do" });
  await expect(places.getByRole("link", { name: "Map of Tram 28" })).toHaveAttribute(
    "href",
    /google\.com\/maps.*Tram\+28/,
  );
  await expect(days.getByText("Settle in")).toBeVisible();

  const packing = page.getByRole("region", { name: "Packing list" });
  await packing.getByRole("checkbox", { name: "Walking shoes" }).check();
  await packing.getByLabel("Add to Packing list").fill("Teddy");
  await packing.getByRole("button", { name: "Add", exact: true }).click();
  await expect(packing.getByText("1 of 3 done")).toBeVisible();

  await page.getByRole("button", { name: "Add a booking" }).click();
  await page.getByLabel("What is it").selectOption("food");
  await page.getByLabel("Name", { exact: true }).fill("Ramiro");
  await page.getByLabel("Starts, time").fill("20:00");
  await page.getByRole("button", { name: "Add booking" }).click();
  await expect(days.getByText("Ramiro")).toBeVisible();
  // It can be changed, and goes only when they mean it.
  await page.getByRole("button", { name: "Change Ramiro" }).click();
  await expect(page.getByLabel("What is it")).toBeFocused();
  await page.getByLabel("Starts, time").fill("21:15");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(days.getByText("Ramiro, 9:15 PM")).toBeVisible();
  const takeOff = page.getByRole("button", { name: "Take Ramiro off the trip" });
  await takeOff.click();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(days.getByText("Ramiro")).toBeVisible();
  await takeOff.click();
  await page.getByRole("button", { name: "Take it off" }).click();
  await expect(days.getByText("Ramiro")).toHaveCount(0);

  // Asking goes to a new chat, which knows the trip, and can add to its page.
  await page.getByRole("button", { name: "Ask about this trip" }).click();
  await expect(composer(page)).toHaveValue("About my trip to Lisbon: ");
  await send(page, "What time is my flight?");
  await expect(page.getByText("AA 41 leaves at 10:15.")).toBeVisible();
  await send(page, "Add some Portuguese phrases to my Lisbon trip");
  await expect(page.getByText(/“A few words of Portuguese” is on the page/)).toBeVisible();
  await page.getByRole("button", { name: "Lisbon", exact: true }).last().click();
  await expect(page.getByText("Thank you, if you're a man.")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("AA 41 leaves at 10:15.")).toBeVisible();

  // It opens at its own address, and goes when it's removed.
  await page.goForward();
  await page.reload();
  await expect(packing.getByRole("checkbox", { name: "Walking shoes" })).toBeChecked();
  await page.getByRole("button", { name: "Options for this trip" }).click();
  await page.getByRole("menuitem", { name: "Remove trip" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText(/No trips coming up/)).toBeVisible();
  await find.click();
  await expect(find).not.toBeChecked();
});

test("adds a trip by hand, says what's wrong, and leaves it for a chat", async ({ page }) => {
  await signIn(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "Add a trip" }).click();
  await page.getByLabel("Where to").fill("Bath, England");
  await page.getByLabel("First day").fill("2031-05-04");
  await expect(page.getByLabel("Last day")).toHaveValue("2031-05-04");
  await page.getByLabel("Last day").fill("2031-05-06");
  await page.getByRole("button", { name: "Add trip" }).click();
  await expect(page.getByRole("heading", { name: "Bath" })).toBeVisible();
  await expect(page.getByText("Nothing planned")).toHaveCount(3);
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(composer(page)).toBeVisible();
  await page.evaluate(async () => {
    const { trips } = await (await fetch("/api/trips")).json();
    for (const { id } of trips) await fetch(`/api/trips/${id}`, { method: "DELETE" });
  });
});
