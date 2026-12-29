import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

// A phone in Chicago. The fake FlightAware has the flight 40 minutes late, and by the
// fake Google Maps it's 48 minutes to O'Hare from where the fake Home Assistant has the owner.
test.use({
  viewport: { width: 390, height: 844 },
  timezoneId: "America/Chicago",
  hasTouch: true,
});

test("gets the owner to their flight, and shows the boarding pass without signal", async ({
  page,
  context,
}) => {
  await signIn(page);
  // A flight tomorrow at 5 PM, so it doesn't matter when the test runs.
  const { id, day, homeWasOff } = await page.evaluate(async () => {
    const day = new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE");
    const put = (url: string, body: unknown, method = "PUT") =>
      fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const homeWasOff = !(await (await fetch("/api/home")).json()).home;
    if (homeWasOff) await put("/api/home", { url: "http://ha.local:8123", token: "good" });
    await put("/api/flight-status", { key: "good-key" });
    await put("/api/travel-time", { key: "good-key" });
    const made = await put(
      "/api/trips",
      { title: "Newark", destination: "Newark", startsOn: day, endsOn: day },
      "POST",
    );
    const { id } = await made.json();
    await put(
      `/api/trips/${id}/bookings`,
      {
        kind: "flight",
        title: "AA 41",
        from: "Chicago (ORD)",
        to: "Newark (EWR)",
        start: `${day}T17:00`,
        end: `${day}T20:10`,
        confirmation: "HK4P2L",
      },
      "POST",
    );
    return { id, day, homeWasOff };
  });

  // A new chat has the flight and the storm floating over it, with what could go wrong.
  await page.goto("/");
  const now = page.getByRole("region", { name: "What matters today" });
  await expect(now.getByText("AA 41 to Newark")).toBeVisible();
  await expect(now.getByText("Tomorrow at 5:40 PM")).toBeVisible();
  await expect(now.getByText("40 minutes late so far")).toBeVisible();
  await expect(now.getByText(/Winter Storm Warning until /)).toBeVisible();
  await expect(now.getByText("Checked just now")).toBeVisible();
  // The question goes below what was being written.
  await composer(page).fill("Half a thought");
  await now.getByRole("button", { name: "Ask Alfred what to do" }).click();
  await expect(composer(page)).toHaveValue(
    /^Half a thought\n\nLook at my flight AA 41 to Newark, tomorrow at 5:40 PM/,
  );
  // With the keyboard up, the message box can still be reached.
  await page.setViewportSize({ width: 390, height: 420 });
  await composer(page).click();
  await composer(page).fill("");
  await page.setViewportSize({ width: 390, height: 844 });
  await now.getByRole("link", { name: "AA 41 to Newark" }).click();
  await expect(page).toHaveURL(new RegExp(`/trips/${id}/today`));

  await page.goto(`/trips/${id}/today`);
  const next = page.getByRole("region", { name: "Next" });
  // Leaves at 5:40, two hours there, 48 minutes to drive.
  await expect(next.getByText("Leave by 2:52 PM")).toBeVisible();
  await expect(next.getByText("AA 41 leaves at 5:40 PM, so be at ORD by 3:40 PM.")).toBeVisible();
  await expect(next.getByText(/48 min by car from home/)).toBeVisible();
  await expect(next.getByText(/14 of it traffic/)).toBeVisible();
  await expect(next.getByRole("link", { name: "Navigate" })).toHaveAttribute(
    "href",
    /google\.com\/maps\/dir.*destination=41\.9786/,
  );
  await next.getByLabel("Be at the airport").selectOption("90");
  await expect(next.getByText("Leave by 3:22 PM")).toBeVisible();

  const flight = page.getByRole("region", { name: "AA 41" });
  await expect(flight.getByText("Delayed 40 min")).toBeVisible();
  await expect(flight.getByText("gate C18")).toBeVisible();
  // The weather at both airports, and what their own forecasts warn of.
  await expect(flight.getByText("Low clouds or fog")).toHaveCount(2);
  await expect(flight.getByRole("link", { name: "Seats and bags" })).toHaveAttribute(
    "href",
    /aa\.com/,
  );

  // On the day itself the airport shows too, with estimates said to be estimates.
  await page.clock.setSystemTime(new Date(`${day}T14:00:00-06:00`));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  const airport = page.getByRole("region", { name: /O'Hare/ });
  await expect(airport.getByText(/Security: about 22 minutes, 6 with PreCheck/)).toBeVisible();
  await expect(airport.getByText(/An estimate for this hour, not a measurement/)).toBeVisible();
  await expect(airport.getByText(/Departures are 16 minutes to 30 minutes late/)).toBeVisible();
  await page.clock.setSystemTime(new Date());

  // Keep a boarding pass, and show it over the whole screen.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP8z4APMOGVHbHSAEEsAROxCnMTAAAAAElFTkSuQmCC",
    "base64",
  );
  const chooser = page.waitForEvent("filechooser");
  await flight.getByRole("button", { name: "Boarding pass" }).click();
  await (await chooser).setFiles({ name: "pass.png", mimeType: "image/png", buffer: png });
  const pass = flight.getByRole("button", { name: /^Boarding pass Tap to show it/ });
  await pass.click();
  const viewer = page.getByRole("dialog", { name: "Boarding pass" });
  await expect(viewer.getByRole("img", { name: "Boarding pass" })).toHaveJSProperty(
    "naturalWidth",
    10,
  );
  await viewer.getByRole("button", { name: "Close" }).click();

  // At the airport with no signal, opening the app from its icon still has the pass.
  await page.reload();
  await expect(pass).toBeVisible();
  await expect(page.getByText(/Alfred can't be reached/)).toHaveCount(0);
  await context.setOffline(true);
  await page.clock.setSystemTime(new Date(Date.now() + 10 * 60_000));
  await page.goto("/");
  await expect(page).toHaveURL(/\/trips$/);
  // Ten minutes before midnight, those ten minutes make it today.
  await page.getByRole("button", { name: /(Tomorrow|Day 1 of 1) Newark/ }).click();
  await page.getByRole("button", { name: "On the day" }).click();
  await expect(page.getByText(/Alfred can't be reached. This is from/)).toBeVisible();
  await pass.click();
  await expect(viewer.getByRole("img", { name: "Boarding pass" })).toHaveJSProperty(
    "naturalWidth",
    10,
  );
  await viewer.getByRole("button", { name: "Close" }).click();
  await context.setOffline(false);

  await page.evaluate(
    async ({ id, homeWasOff }) => {
      await fetch(`/api/trips/${id}`, { method: "DELETE" });
      await fetch("/api/flight-status", { method: "DELETE" });
      await fetch("/api/travel-time", { method: "DELETE" });
      if (homeWasOff) await fetch("/api/home", { method: "DELETE" });
    },
    { id, homeWasOff },
  );
});

test("tells the weather where the owner is, alerts first", async ({ page }) => {
  await signIn(page);
  const wasOff = await page.evaluate(async () => {
    const { home } = await (await fetch("/api/home")).json();
    if (home) return false;
    const headers = { "content-type": "application/json" };
    const body = JSON.stringify({ url: "http://ha.local:8123", token: "good" });
    await fetch("/api/home", { method: "PUT", headers, body });
    return true;
  });
  await send(page, "What's the weather like?");
  await expect(page.getByText(/^Winter Storm Warning until/)).toBeVisible();
  const card = page.getByRole("region", { name: "Weather, home" });
  await expect(card.getByRole("listitem")).toHaveCount(4);
  await expect(card.getByRole("img", { name: "Rain" })).toBeVisible();
  if (wasOff) await page.evaluate(() => fetch("/api/home", { method: "DELETE" }));
});

test("takes a Google Maps or FlightAware key only when it works", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/connections");
  for (const [title, service, refusal] of [
    ["Maps and places", "Google Maps", "Google turned the key down"],
    ["Flight status", "FlightAware", "FlightAware turned the key down"],
  ] as const) {
    await page.getByRole("button", { name: new RegExp(`^${title}`) }).click();
    await page.getByRole("button", { name: `Add a ${service} key` }).click();
    await page.getByLabel(`${service} key`).fill("wrong-key");
    await page.getByRole("button", { name: "Save key" }).click();
    await expect(page.getByRole("alert")).toContainText(refusal);
    await page.getByLabel(`${service} key`).fill("good-key");
    await page.getByRole("button", { name: "Save key" }).click();
    await expect(page.getByText(`A ${service} key is saved.`)).toBeVisible();
    await page.getByRole("button", { name: `Remove the ${service} key` }).click();
    await expect(page.getByRole("button", { name: `Add a ${service} key` })).toBeVisible();
  }
});

test("a flight tomorrow opens on the flight's day, not today", async ({ page }) => {
  await signIn(page);
  const { id, tomorrow } = await page.evaluate(async () => {
    const day = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE");
    const post = async (url: string, body: unknown) =>
      (
        await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      ).json();
    const trip = { title: "Tulsa", destination: "Tulsa", startsOn: day(-2), endsOn: day(1) };
    const { id } = await post("/api/trips", trip);
    const flight = { kind: "flight", title: "WN 604", from: "Tulsa (TUL)", to: "Chicago (MDW)" };
    await post(`/api/trips/${id}/bookings`, { ...flight, start: `${day(1)}T17:40` });
    return { id, tomorrow: day(1) };
  });
  await page.goto(`/trips/${id}/today?day=${tomorrow}`);
  const flight = page.getByRole("region", { name: "WN 604" });
  await expect(flight.getByRole("link", { name: "Check in" })).toHaveAttribute(
    "href",
    /southwest\.com/,
  );
  // And so does tomorrow's flight on Today.
  await page.goto("/today");
  await page.getByRole("link", { name: /WN 604 to Chicago, tomorrow at 5:40 PM/ }).click();
  await expect(page).toHaveURL(new RegExp(`/trips/${id}/today\\?day=${tomorrow}$`));
  await expect(flight).toBeVisible();
  await page.evaluate((id) => fetch(`/api/trips/${id}`, { method: "DELETE" }), id);
});
