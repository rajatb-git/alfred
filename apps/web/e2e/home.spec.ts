import { expect, type Page, test } from "@playwright/test";
import { send, signIn } from "./helpers";

// The fake server answers any Home Assistant address from a pretend house: lights, a lock, a
// garage, a shopping list and a "good night" script. A token of "wrong-token" is refused.

/** Connects the pretend Home Assistant, unless an earlier test already has. */
async function withHome(page: Page) {
  await page.evaluate(async () => {
    const servers: { kind: string }[] = await (await fetch("/api/mcp/servers")).json();
    if (servers.some((s) => s.kind === "home-assistant")) return;
    await fetch("/api/mcp/servers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "home-assistant",
        baseUrl: "http://homeassistant.local:8123",
        token: "good-token",
      }),
    });
  });
  // Chats only use servers the page knows about, so load the list afresh.
  await page.reload();
  await page.locator(".aui-composer-input").waitFor();
}

test("connects Home Assistant, explains a bad token, and saves a good one", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Connections" }).click();
  await expect(page).toHaveURL(/\/settings\/connections$/);

  await page.getByRole("button", { name: "Connect Home Assistant" }).click();
  await page.getByLabel("Address").fill("http://homeassistant.local:8123/lovelace/0");
  await page.getByLabel("Long-lived access token").fill("wrong-token");
  await page.getByRole("button", { name: "Connect", exact: true }).click();

  const row = page.getByRole("listitem", { name: "Home" });
  await expect(row.getByText("homeassistant.local:8123")).toBeVisible();
  await expect(row.getByText(/Home Assistant turned the token down/)).toBeVisible();

  await row.getByRole("button", { name: "Change the address or token" }).click();
  await row.getByLabel("New long-lived access token").fill("good-token");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row.getByText(/Connected, \d+ tools/)).toBeVisible();

  // Each tool says what it does unless told otherwise.
  await row.getByRole("button", { name: /Choose tool by tool/ }).click();
  await expect(row.getByRole("combobox", { name: "When HassTurnOff asks first" })).toHaveText(
    /Usually asks for locks and doors/,
  );

  await row.getByRole("radio", { name: "Every time" }).click();
  await expect(row.getByText("Everything waits for your OK, even looking")).toBeVisible();
  await row.getByRole("radio", { name: "When it matters" }).click();
  await expect(row.getByText(/Locks, doors, the alarm, heating and scripts wait/)).toBeVisible();
});

test("looks around the house and switches a lamp without asking", async ({ page }) => {
  await signIn(page);
  await withHome(page);

  await send(page, "What's on at home?");
  const overview = page.getByRole("region", { name: "Home right now" });
  await expect(overview.getByText("Kitchen Light")).toBeVisible();
  await expect(overview.getByText("On, 80%")).toBeVisible();

  await send(page, "Turn on the lounge lamp");
  await expect(page.getByText("Turned on Lounge Lamp")).toBeVisible();
  await expect(page.getByText("Lounge Lamp is on.")).toBeVisible();
});

test("asks before unlocking the door, and runs a script only when approved", async ({ page }) => {
  await signIn(page);
  await withHome(page);

  await send(page, "Unlock the front door");
  const unlock = page.getByRole("region", { name: "Unlock Front Door" });
  await expect(unlock.getByText("Locks always wait for your OK.")).toBeVisible();
  await unlock.getByRole("button", { name: "Unlock" }).click();
  await expect(unlock.getByText("Unlocked Front Door")).toBeVisible();
  await expect(page.getByText("Front Door is unlocked.")).toBeVisible();

  await send(page, "Good night");
  const script = page.getByRole("region", { name: "Run “Good night”" });
  await script.getByPlaceholder("Or tell Alfred what to change").fill("Leave the hall light on");
  await script.getByRole("button", { name: "Ask for changes" }).click();
  await expect(script.getByText("Left as it was")).toBeVisible();
  await expect(script.getByText("“Leave the hall light on”")).toBeVisible();

  // The door is still unlocked, because the script never ran.
  await send(page, "What's on at home?");
  await expect(
    page
      .getByRole("region", { name: "Home right now" })
      .last()
      .getByText("Front Door is unlocked."),
  ).toBeVisible();
});
