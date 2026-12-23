import { expect, type Page, test } from "@playwright/test";
import { send, signIn } from "./helpers";

/** Connects the fake Home Assistant, Google account and Google Maps key where they aren't yet. */
async function connectAll(page: Page) {
  await page.evaluate(async () => {
    const put = (url: string, body: unknown) =>
      fetch(url, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const { home } = await (await fetch("/api/home")).json();
    if (!home) await put("/api/home", { url: "http://ha.local:8123", token: "good" });
    await put("/api/travel-time", { key: "good-key" });
    const accounts: unknown[] = await (await fetch("/api/google/accounts")).json();
    if (accounts.length) return;
    const { url } = await (await fetch("/api/google/connect")).json();
    await fetch(url);
  });
}

test("answers everyday questions: places, drives, people, sums, scores and shopping", async ({
  page,
}) => {
  await signIn(page);
  await connectAll(page);
  await page.reload();

  await send(page, "Find Thai food near me");
  const places = page.getByRole("list", { name: "Places" });
  await expect(places.getByText(/4\.6 from 1,240 reviews, .* miles away, open now/)).toBeVisible();
  await expect(places.getByRole("link", { name: "(555) 010-0142" })).toHaveAttribute(
    "href",
    "tel:(555) 010-0142",
  );

  await send(page, "How long is the drive to work?");
  await expect(
    page.getByText(/^The drive from home to Work takes 48 minutes/).first(),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Uber" })).toHaveAttribute(
    "href",
    /^https:\/\/m\.uber\.com\/ul\/\?action=setPickup.*41\.8786/,
  );
  await expect(page.getByRole("link", { name: "Open Lyft" })).toBeVisible();

  await send(page, "What's Priya's number?");
  const people = page.getByRole("list", { name: "Contacts" });
  await expect(people.getByRole("link", { name: "+1 555 010 0199 (mobile)" })).toHaveAttribute(
    "href",
    "tel:+1 555 010 0199",
  );

  // An email to a name shows the address it goes to before it's sent.
  await send(page, "Email Priya that I'm running late");
  await expect(page.getByText("priya@example.com").last()).toBeVisible();
  await page.getByRole("button", { name: "Don't send" }).click();
  await expect(page.getByText("Not sent", { exact: true })).toBeVisible();

  await send(page, "Split the bill three ways");
  await expect(page.getByText("(247.60 + 18.5%) / 3 = 97.802").first()).toBeVisible();

  await send(page, "Did the Bears win?");
  await expect(page.getByText(/Buffalo Bills beat Chicago Bears 34 to 28/).first()).toBeVisible();

  await send(page, "Add eggs to the shopping list");
  await expect(page.getByRole("button", { name: /Added to Shopping.*Eggs/ })).toBeVisible();
  await page.evaluate(() => fetch("/api/travel-time", { method: "DELETE" }));
});
