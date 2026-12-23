import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

// The fake server has two pretend shops' shipping emails, and the manual of a "Lumo EM500"
// espresso machine online.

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
  await page.getByRole("button", { name: "Add a product" }).click();
  await page.getByLabel("Product", { exact: true }).fill("Grinder");
  await page.getByLabel("Make and model").fill("Lumo GR200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("found no manual that names Lumo GR200");
  // Some makers' sites turn programs away, so the owner gets the link to open.
  await page.getByLabel("Make and model").fill("Lumo TH100");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("they don't let Alfred in");
  await expect(page.getByRole("link", { name: "Lumo TH100 owner's guide" })).toHaveAttribute(
    "href",
    "https://support.lumo-coffee.example/th100",
  );
  await page.getByLabel("Make and model").fill("Lumo GR200");
  await page.getByLabel("Manual file").setInputFiles({
    name: "gr200.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Lumo GR200 grinder. Brush out the burrs once a week."),
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: "Grinder" })).toBeVisible();

  for (const model of ["Lumo GR200", "Lumo EM500"]) {
    await page.getByRole("button", { name: `Delete ${model}` }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("button", { name: `Delete ${model}` })).toHaveCount(0);
  }
  await expect(page.getByText("None yet.")).toBeVisible();
});
