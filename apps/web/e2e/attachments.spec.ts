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
  await send(page, "What's in it?");
  await expect(
    page.getByText('I read "notes.txt". It starts: Buy oat milk and call the plumber.'),
  ).toBeVisible();
});

test("an attached image reaches a model that can see", async ({ page }) => {
  await signIn(page);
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
  await send(page, "Look at this");
  await expect(page.getByText("I can see the image you sent.")).toBeVisible();
});
