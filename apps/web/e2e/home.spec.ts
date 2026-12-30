import { expect, type Page, test } from "@playwright/test";
import { send, signIn } from "./helpers";

// The fake server answers any Home Assistant address from a pretend house, "Fernhill": lights,
// a front door lock, a garage, an alarm, a camera and a few automations. A token of
// "wrong-token" is refused.

/** Connects the pretend Home Assistant, unless an earlier test already has. */
async function withHome(page: Page) {
  await page.evaluate(async () => {
    const { home } = await (await fetch("/api/home")).json();
    if (home) return;
    await fetch("/api/home", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://homeassistant.local:8123", token: "good-token" }),
    });
  });
  // The composer only offers the house once the page knows it's connected.
  await page.reload();
  await page.locator(".aui-composer-input").waitFor();
}

test("connects Home Assistant, explains a bad token, and saves a good one", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Connections" }).click();
  await expect(page).toHaveURL(/\/settings\/connections$/);

  await page.getByRole("button", { name: /^Home Assistant/ }).click();
  await page.getByRole("button", { name: "Connect Home Assistant" }).click();
  // Empty, the browser asks for the address before anything is sent.
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  expect(
    await page
      .getByLabel("Address", { exact: true })
      .evaluate((el: HTMLInputElement) => el.validity.valid),
  ).toBe(false);
  await page
    .getByLabel("Address", { exact: true })
    .fill("http://homeassistant.local:8123/lovelace/0");
  await page.getByLabel("Long-lived access token").fill("wrong-token");
  await page.getByRole("button", { name: "Connect", exact: true }).click();

  const row = page.getByRole("region", { name: "Home" });
  await expect(row.getByText("homeassistant.local:8123")).toBeVisible();
  // The form is gone, so focus moves to the new connection's options.
  await expect(row.getByRole("button", { name: "Options for Home" })).toBeFocused();
  await expect(row.getByText(/Home Assistant turned the token down/)).toBeVisible();
  const toast = page.getByRole("region", { name: /Notifications/ });
  await expect(toast.getByText("Saved, but it isn't connected")).toBeVisible();
  await expect(toast.getByText(/turned the token down/)).toBeVisible();

  await row.getByRole("button", { name: "Change the address or token" }).click();
  await expect(page.getByText("Leave it empty to keep the saved one.")).toBeVisible();
  await page.getByLabel("Long-lived access token").fill("good-token");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row.getByText(/Connected to Fernhill, \d+ entities/)).toBeVisible();
});

test("looks around the house, and switches a lamp and runs a script without asking", async ({
  page,
}) => {
  await signIn(page);
  await withHome(page);

  await send(page, "What's on at home?");
  const overview = page.getByRole("region", { name: "The house right now" });
  await expect(overview.getByText("Kitchen Light")).toBeVisible();
  await expect(overview.getByText("On, 80%")).toBeVisible();
  // Four rooms at first, the rest on request.
  await expect(overview.getByRole("heading", { name: "Garden" })).toBeHidden();
  await overview.getByRole("button", { name: /^Show all \d+ rooms$/ }).click();
  await expect(overview.getByRole("heading", { name: "Garden" })).toBeVisible();

  await send(page, "Turn on the lounge lamp");
  await expect(page.getByText("Turned on Lounge Lamp")).toBeVisible();
  await expect(page.getByText("Lounge Lamp is on.")).toBeVisible();

  await send(page, "Good night");
  await expect(page.getByText("Ran “Good night”")).toBeVisible();
  await expect(page.getByText(/^Good night\. The downstairs lights are off/)).toBeVisible();
});

test("asks before unlocking the door or opening the garage", async ({ page }) => {
  await signIn(page);
  await withHome(page);

  await send(page, "Unlock the front door");
  const unlock = page.getByRole("region", { name: /^Unlock Front door$/i });
  await expect(unlock.getByText("Locks always wait for your OK.")).toBeVisible();
  await unlock.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(unlock.getByText("Unlocked Front Door")).toBeVisible();
  await expect(page.getByText("Front Door is unlocked.")).toBeVisible();

  await send(page, "Open the garage");
  const garage = page.getByRole("region", { name: /^Open Garage door$/i });
  await expect(garage.getByText("Garage doors always wait for your OK.")).toBeVisible();
  await garage.getByPlaceholder("Or tell Alfred what to change").fill("Not while I'm out");
  await garage.getByRole("button", { name: "Ask for changes" }).click();
  await expect(garage.getByText("Left as it was")).toBeVisible();
  await expect(garage.getByText("“Not while I'm out”")).toBeVisible();

  // The unlocked door is pointed out, and its room comes first.
  await send(page, "What's on at home?");
  const overview = page.getByRole("region", { name: "The house right now" }).last();
  await expect(overview.getByText("Front Door is unlocked.")).toBeVisible();
  await expect(overview.getByRole("heading").first()).toHaveText("Hallway");

  await send(page, "Lock the front door");
  await page
    .getByRole("region", { name: /^Lock Front door$/i })
    .getByRole("button", { name: "Lock", exact: true })
    .click();
  await expect(page.getByText("Front Door is locked.")).toBeVisible();
});

test("a yes on one device shows on the other, which can't answer again", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await withHome(page);
  await send(page, "Unlock the front door");
  const card = { name: /^Unlock Front door$/i };
  await expect(page.getByRole("region", card).getByText("Locks always wait")).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/thr_/);

  // Pressed without a connection, the button is there again afterwards.
  await page.context().setOffline(true);
  const here = page.getByRole("region", card);
  await here.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(page.getByText(/^This didn't get to Alfred/)).toBeVisible();
  await page.context().setOffline(false);
  await expect(here.getByRole("button", { name: "Unlock", exact: true })).toBeVisible();

  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const phone = await other.newPage();
  await phone.goto(page.url());
  const there = phone.getByRole("region", card);
  await there.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(there.getByText("Unlocked Front Door")).toBeVisible();

  await expect(page.getByRole("region", card).getByText("Unlocked Front Door")).toBeVisible();
  await expect(page.getByText("Front Door is unlocked.")).toBeVisible();
  await phone.reload();
  await expect(there.getByText("Unlocked Front Door")).toBeVisible();
  await other.close();
  await send(page, "Lock the front door");
  await page
    .getByRole("region", { name: /^Lock Front door$/i })
    .getByRole("button", { name: "Lock", exact: true })
    .click();
  await expect(page.getByText("Front Door is locked.")).toBeVisible();
});

test("asks about two actions in turn, and a message in between leaves the first as done", async ({
  page,
}) => {
  await signIn(page);
  await withHome(page);

  await send(page, "Unlock the door and open the garage");
  const unlock = page.getByRole("region", { name: /^Unlock Front door$/i });
  const garage = page.getByRole("region", { name: /^Open Garage door$/i });
  await expect(page.getByText("Next: opening garage door")).toBeVisible();
  await unlock.getByRole("button", { name: "Unlock", exact: true }).click();
  await expect(unlock.getByText("Unlocked Front Door")).toBeVisible();
  await expect(garage.getByText("Garage doors always wait for your OK.")).toBeVisible();

  await send(page, "Lock the front door");
  await page
    .getByRole("region", { name: /^Lock Front door$/i })
    .getByRole("button", { name: "Lock", exact: true })
    .click();
  await expect(page.getByText("Front Door is locked.")).toBeVisible();
  await expect(unlock.getByText("Unlocked Front Door")).toBeVisible();
  await expect(garage.getByRole("button", { name: "Open", exact: true })).toHaveCount(0);

  await send(page, "Unlock the door and open the garage");
  await unlock.last().getByRole("button", { name: "Unlock", exact: true }).click();
  await garage.last().getByRole("button", { name: "Leave it" }).click();
  await expect(garage.last().getByText("Left as it was")).toBeVisible();

  await send(page, "Lock the front door");
  await page
    .getByRole("region", { name: /^Lock Front door$/i })
    .last()
    .getByRole("button", { name: "Lock", exact: true })
    .click();
  await expect(page.getByText("Front Door is locked.").last()).toBeVisible();
});

test("reads the history and logbook, looks through the camera, notifies and saves an automation", async ({
  page,
}) => {
  await signIn(page);
  await withHome(page);

  await send(page, "How cold has it been today?");
  await expect(page.getByText("Outdoor Temperature over the last day")).toBeVisible();
  await expect(page.getByText(/^-?[\d.]+ to [\d.]+ °C$/)).toBeVisible();

  await send(page, "What happened while I was out?");
  await expect(page.getByText("was unlocked").first()).toBeVisible();

  await send(page, "Who's at the door?");
  const snapshot = page.getByRole("img", { name: "Snapshot from Front Door Camera" });
  await expect(snapshot).toBeVisible();
  await expect(snapshot).toHaveJSProperty("complete", true);
  await expect(
    page.getByText("A parcel is on the doorstep, and nobody is at the door.").first(),
  ).toBeVisible();

  await send(page, "Send me a notification when the washing is done");
  await expect(page.getByText("Sent “Laundry” to Alex phone")).toBeVisible();

  await send(page, "Make an automation that starts the coffee machine at seven");
  const saved = page.getByRole("button", { name: "Saved the automation “Coffee at seven”" });
  await saved.click();
  await expect(page.getByText("time, at 07:00:00")).toBeVisible();
  await expect(page.getByText("Saved “Coffee at seven”.")).toBeVisible();
});
