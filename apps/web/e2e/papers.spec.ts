import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

// The fake server has two pretend shops' shipping emails, a pretend Paperless with two documents
// (a token of "wrong-token" is refused), and the manual of a "Lumo EM500" espresso machine online.

test("tracks packages from shipping emails, and says what's arriving today", async ({ page }) => {
  await signIn(page);
  await page.evaluate(async () => {
    const accounts: unknown[] = await (await fetch("/api/google/accounts")).json();
    if (accounts.length) return;
    const { url } = await (await fetch("/api/google/connect")).json();
    await fetch(url);
  });
  await page.goto("/settings/packages");
  const track = page.getByRole("switch", { name: "Track packages from my email" });
  await track.click();
  const list = page.getByRole("listitem");
  await expect(list.filter({ hasText: "Ridgeline Outdoor" })).toContainText(
    "Out for delivery, due today",
  );
  const mugs = list.filter({ hasText: "Clay & Kiln: Two stoneware mugs" });
  await expect(mugs).toContainText(/Delivered /);
  await expect(page.getByText("Last looked just now")).toBeVisible();

  await page.goto("/");
  await send(page, "What's arriving today?");
  const card = page.getByRole("region", { name: "Your packages" });
  await expect(card.getByText("Out for delivery, due today")).toBeVisible();
  await expect(page.getByText("Arriving today: Ridgeline Outdoor.")).toBeVisible();

  await page.goto("/settings/packages");
  await page.getByRole("button", { name: "Remove the package from Clay & Kiln" }).click();
  await expect(mugs).toHaveCount(0);
  await track.click();
  await expect(track).not.toBeChecked();
});

test("connects Paperless, finds a document and reads it", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/connections");
  await page.getByRole("button", { name: "Connect Paperless" }).click();
  await page.getByLabel("Paperless address").fill("http://paperless.local:8000/dashboard");
  await page.getByLabel("API token").fill("wrong-token");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Paperless turned the token down");
  await page.getByLabel("API token").fill("good-token");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected to Paperless, 2 documents")).toBeVisible();

  await page.goto("/");
  await send(page, "Find my papers about car insurance");
  const found = page.getByRole("region", { name: "Paperless for “car insurance”" });
  await expect(found.getByRole("link", { name: "Car insurance renewal 2026" })).toHaveAttribute(
    "href",
    "http://paperless.local:8000/documents/41/details",
  );
  await expect(found.getByText(/^Harbour Mutual, Insurance, /)).toBeVisible();
  await send(page, "Read document 41");
  await expect(page.getByText(/It says: Harbour Mutual\. Your car insurance renews/)).toBeVisible();
});

test("saves a manual from the web, answers from its page, and deletes it", async ({ page }) => {
  await signIn(page);
  await send(page, "Save the manual for my Lumo EM500");
  await expect(page.getByRole("link", { name: "Espresso machine, Lumo EM500" })).toBeVisible();
  await send(page, "How do I clean my espresso machine?");
  await expect(page.getByText(/Put the cleaning disc .* \(page 3\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "3", exact: true })).toHaveAttribute(
    "href",
    /\/api\/uploads\/upl_\w+\/content#page=3$/,
  );

  await page.goto("/settings/manuals");
  await expect(page.getByText("Lumo EM500, 6 pages")).toBeVisible();
  // With only the model, Alfred looks online; there's none to find, and what was typed stays.
  await page.getByRole("button", { name: "Add a manual" }).click();
  await page.getByLabel("Product").fill("Grinder");
  await page.getByLabel("Make and model").fill("Lumo GR200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("found no manual that names Lumo GR200");
  await page.getByLabel("Manual file").setInputFiles({
    name: "gr200.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Lumo GR200 grinder. Brush out the burrs once a week."),
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "Grinder" })).toBeVisible();

  for (const model of ["Lumo GR200", "Lumo EM500"]) {
    await page.getByRole("button", { name: `Delete the ${model} manual` }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("button", { name: `Delete the ${model} manual` })).toHaveCount(0);
  }
  await expect(page.getByText("None yet.")).toBeVisible();
});
