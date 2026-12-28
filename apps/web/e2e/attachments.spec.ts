import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test("a text file is uploaded, sent and read by Alfred", async ({ page }) => {
  await signIn(page);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add Attachment" }).click(),
  ]);
  await chooser.setFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Buy oat milk and call the plumber."),
  });
  await expect(page.getByLabel(/Document attachment notes\.txt$/)).toBeVisible();
  await expect(page.getByText("notes.txt", { exact: true })).toBeVisible();
  await send(page, "What's in it?");
  await expect(
    page.getByText('I read "notes.txt". It starts: Buy oat milk and call the plumber.'),
  ).toBeVisible();

  // The sent file opens from Alfred in a new tab.
  const [opened] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("link", { name: "Open notes.txt" }).click(),
  ]);
  await expect(opened.locator("body")).toContainText("Buy oat milk");
  await opened.close();
});

test("an attached image reaches a model that can see", async ({ page }) => {
  await signIn(page);
  // On a model that can't see, the warning offers one that can.
  await page.getByRole("button", { name: /^Model: Fake Model/ }).click();
  await page.getByRole("option", { name: /Spare Model/ }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add Attachment" }).click(),
  ]);
  // A 1x1 PNG.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await chooser.setFiles({ name: "dot.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText(/can't see images/)).toBeVisible();
  await page.getByRole("button", { name: /^Use Fake Model/ }).click();
  await expect(page.getByText(/can't see images/)).toHaveCount(0);
  await send(page, "Look at this");
  await expect(page.getByText("I can see the image you sent.")).toBeVisible();
});

test("a file that can't be uploaded says why, without a pointer over it", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/uploads", (route) =>
    route.fulfill({ status: 413, json: { error: "That file is too big." } }),
  );
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add Attachment" }).click(),
  ]);
  await chooser.setFiles({
    name: "holiday.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("not really a video"),
  });
  await expect(page.getByText("That file is too big.")).toBeVisible();
  await page.getByRole("button", { name: "Remove holiday.mp4" }).click();
  await expect(page.getByText("That file is too big.")).toHaveCount(0);
});
