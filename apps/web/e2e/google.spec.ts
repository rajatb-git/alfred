import { expect, type Page, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

// The fake server has a pretend Google with a home and a work account, a mailbox and a week of
// calendar. Connecting goes through Alfred's real routes, with Google's sign-in page skipped.

/** Connects both pretend accounts, unless an earlier test already has. */
async function withAccounts(page: Page) {
  await page.evaluate(async () => {
    const accounts: unknown[] = await (await fetch("/api/google/accounts")).json();
    for (let i = accounts.length; i < 2; i++) {
      const { url } = await (await fetch("/api/google/connect")).json();
      await fetch(url);
    }
  });
}

test("connects two Google accounts from settings", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings\/accounts$/);
  await expect(page.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Connect a Google account" }).click();
  await expect(page.getByText("Connected alex@fernhill.example")).toBeVisible();
  await page.getByRole("button", { name: "Connect another account" }).click();
  await expect(page.getByText("Connected alex@lumen-studio.example")).toBeVisible();
  // The sign-in's ?connected= note is read once, then dropped from the address.
  await expect(page).toHaveURL(/\/settings\/accounts$/);

  await page.getByRole("button", { name: "Options for alex@fernhill.example" }).click();
  await page.getByRole("menuitem", { name: "Add a label" }).click();
  await expect(page.getByLabel("Label for alex@fernhill.example")).toBeFocused();
  await page.keyboard.type("Home");
  await page.getByRole("button", { name: "Save" }).click();
  const home = page.getByRole("listitem").filter({ hasText: "alex@fernhill.example" });
  await expect(home.getByText("Home", { exact: true })).toBeVisible();
  await expect(home.getByText("Default", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Options for alex@lumen-studio.example" }).click();
  await page.getByRole("menuitem", { name: "Make default" }).click();
  const work = page.getByRole("listitem").filter({ hasText: "alex@lumen-studio.example" });
  await expect(work.getByText("Default", { exact: true })).toBeVisible();
  await expect(home.getByText("Default", { exact: true })).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Accounts", exact: true })).toHaveCount(0);
});

test("reads mail, and sends only what the owner approves", async ({ page }) => {
  await signIn(page);
  await withAccounts(page);

  await send(page, "what's in my inbox");
  await expect(page.getByText("You have 3 unread conversations")).toBeVisible();
  await expect(page.getByRole("link", { name: /Q1 budget draft/ })).toBeVisible();
  // The mail tools load when they're needed, and stay for the rest of the chat.
  await expect(page.getByText("Used the mail tools")).toBeVisible();

  await send(page, "reply to mum");
  const reply = page.getByRole("region", { name: "Reply" });
  // Who a reply goes to comes from the thread, so the card asks the server.
  await expect(reply.getByText("mum@fernhill.example")).toBeVisible();
  await expect(reply.getByText("Re: Sunday lunch")).toBeVisible();
  await reply.getByRole("button", { name: "Send", exact: true }).click();
  await expect(reply.getByText("Sent", { exact: true })).toBeVisible();
  await expect(reply.getByRole("link", { name: "Open in Gmail" })).toBeVisible();
  await expect(page.getByText("Used the mail tools")).toHaveCount(1);

  await send(page, "email sam about the budget");
  const draft = page.getByRole("region", { name: "New email" });
  await expect(draft.getByText("Q1 budget looks good")).toBeVisible();
  await draft.getByLabel("A note for Alfred").fill("Leave Kim off");
  await draft.getByRole("button", { name: "Ask for changes" }).click();
  await expect(draft.getByText("Not sent")).toBeVisible();
  await expect(draft.getByText("“Leave Kim off”")).toBeVisible();
  await expect(page.getByText("Understood. I've left it as it was.")).toBeVisible();
});

test("adds to the calendar after approval, and books from free time", async ({ page }) => {
  await signIn(page);
  await withAccounts(page);

  await send(page, "what's on my calendar today");
  await expect(page.getByText(/things on today|clear today/)).toBeVisible();

  await send(page, "book coffee with sam");
  const event = page.getByRole("region", { name: "New event" });
  await expect(event.getByText("Coffee with Sam")).toBeVisible();
  await expect(event.getByText("Guests get an invitation by email.")).toBeVisible();
  await event.getByRole("button", { name: "Add to calendar" }).click();
  await expect(event.getByText("Added to the calendar")).toBeVisible();
  await expect(page.getByText("It's in your calendar")).toBeVisible();

  await send(page, "pencil in something");
  await expect(page.getByText("Not added: Give the event a title.")).toBeVisible();
  await send(page, "pencil in the dentist");
  const dentist = page.getByRole("region", { name: "New event" }).last();
  await expect(dentist.getByText("Dentist")).toBeVisible();
  // No account named, so the card says which one it goes in.
  await expect(dentist.getByText(/^(Home|Work|alex@\S+)$/)).toBeVisible();
  await dentist.getByRole("button", { name: "Don't add" }).click();
  await expect(dentist.getByText("Not added")).toBeVisible();

  await send(page, "cancel climbing");
  const removal = page.getByRole("region", { name: "Delete event" });
  await expect(removal.getByText("Climbing")).toBeVisible();
  await removal.getByRole("button", { name: "Keep it" }).click();
  await expect(removal.getByText("Kept")).toBeVisible();

  await send(page, "when am I free");
  await expect(page.getByText(/first free half hour/)).toBeVisible();
  await page
    .getByRole("button", { name: /Book it\.$/ })
    .first()
    .click();
  await expect(composer(page)).toHaveValue(/^Book .+ at \d\d:\d\d$/);
});

test("keeps the to-do list, and deletes a to-do only after approval", async ({ page }) => {
  await signIn(page);
  await withAccounts(page);

  await send(page, "what's on my to-do list");
  await expect(page.getByText(/You have \d+ things to do/)).toBeVisible();
  await page.getByRole("button", { name: /Looked at your to-dos/ }).click();
  await expect(page.getByText("Renew the car insurance")).toBeVisible();

  await send(page, "add buy stamps to my tasks");
  await expect(page.getByText("Added to My Tasks")).toBeVisible();
  await expect(page.getByText("Added to your tasks, due tomorrow.")).toBeVisible();

  await send(page, "tick off the boiler");
  await expect(
    page.getByRole("button", { name: /^Ticked off “Book the boiler service”/ }),
  ).toBeVisible();

  await send(page, "tick off something");
  await expect(
    page.getByText(
      "Couldn't change the to-do: Alfred asked for this the wrong way, so nothing was done. It can try again.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Which to-do do you mean?")).toBeVisible();

  await send(page, "delete the wrapping paper");
  const removal = page.getByRole("region", { name: "Delete to-do" });
  await expect(removal.getByText("Buy wrapping paper")).toBeVisible();
  await removal.getByRole("button", { name: "Keep it" }).click();
  await expect(removal.getByText("Kept")).toBeVisible();
});

test("finds a file in Drive across accounts, and reads it", async ({ page }) => {
  await signIn(page);
  await withAccounts(page);

  await send(page, "Find my files about car");
  const found = page.getByRole("region", { name: "Drive files for “car”" });
  await expect(found.getByRole("link", { name: "Car insurance 2026.pdf" })).toHaveAttribute(
    "href",
    "https://drive.google.com/file/d/d-insurance/view",
  );
  await expect(found.getByRole("link", { name: "Company car policy" })).toBeVisible();
  await expect(found.getByText(/^PDF, changed /)).toBeVisible();

  await send(page, "Read the insurance file");
  await expect(page.getByText(/It says: Harbour Mutual\. Your car insurance renews/)).toBeVisible();
});
