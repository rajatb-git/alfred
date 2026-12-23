import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

test("a web search shows its results and the answer cites them", async ({ page }) => {
  await signIn(page);
  await send(page, "search for sourdough starter care");

  const row = page.getByRole("button", { name: /Searched .* for “sourdough starter care”/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText("3 results");

  const reply = page.locator('[data-role="assistant"]').last();
  await expect(reply.getByText(/A starter wants a daily feed/)).toBeVisible();
  const first = reply.getByRole("link", { name: "Source 1: Keeping a sourdough starter alive" });
  await expect(first).toHaveText("1");
  await expect(
    reply.getByRole("link", { name: "Source 2: How temperature changes fermentation" }),
  ).toBeVisible();

  await first.hover();
  await expect(
    page.getByText("Feed a starter equal weights of flour and water once a day"),
  ).toBeVisible();

  const cited = reply.getByRole("list", { name: "Sources" });
  await expect(cited.getByRole("listitem")).toHaveCount(2);

  await page.mouse.move(0, 0);
  await expect(
    page.getByText("Feed a starter equal weights of flour and water once a day"),
  ).toBeHidden();
  await row.click();
  await expect(page.getByRole("link", { name: /Why is my starter sluggish\?/ })).toBeVisible();
});

test("deep research shows its steps and opens the sources it read", async ({ page }) => {
  await signIn(page);
  await send(page, "research how to keep a sourdough starter alive");

  const card = page.getByRole("region", { name: "Research" });
  await expect(
    card.getByRole("heading", { name: "How to keep a sourdough starter alive" }),
  ).toBeVisible();
  await expect(
    page
      .locator('[data-role="assistant"]')
      .last()
      .getByText(/A starter wants/),
  ).toBeVisible();
  await expect(card).toHaveAttribute("aria-busy", "false");
  await expect(card.getByText("3 sources from 3 searches")).toBeVisible();

  await card.getByRole("button", { name: "Show the steps" }).click();
  await expect(card.getByText("Planned 3 searches")).toBeVisible();
  await expect(card.getByText("Read 3 sources")).toBeVisible();
  await expect(card.getByText("starter fermentation temperature")).toBeVisible();

  await card.getByRole("button", { name: "View sources" }).click();
  const sheet = page.getByRole("dialog", { name: "Sources" });
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByRole("link", { name: "Keeping a sourdough starter alive" }),
  ).toBeVisible();
  await expect(
    sheet.getByText("Feed it equal weights of flour and water once a day"),
  ).toBeVisible();

  // The cards survive a reload: the steps come back from the stored message.
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByRole("button", { name: /^About research how/ }).click();
  await expect(
    page.getByRole("region", { name: "Research" }).getByText("3 sources from 3 searches"),
  ).toBeVisible();
});

test("citations a small model gets wrong still come out as numbered sources", async ({ page }) => {
  await signIn(page);
  await send(page, "search for sloppy sourdough notes");
  const reply = page.locator('[data-role="assistant"]').last();
  await expect(reply.getByText(/A starter wants a daily feed/)).toBeVisible();
  const first = reply.getByRole("link", { name: "Source 1: Keeping a sourdough starter alive" });
  await expect(reply.getByText(/is no source/)).toBeVisible();
  // [n](url) twice in a row is one chip; then [1](url) twice is one more.
  await expect(first).toHaveCount(2);
  await expect(
    reply.getByRole("link", { name: "Source 2: How temperature changes fermentation" }),
  ).toHaveText("2");
  await expect(reply.getByRole("link", { name: /^Source 9/ })).toHaveCount(0);
  // A numbered link to a page no tool returned is a plain link named for its site.
  await expect(reply.getByRole("link", { name: /^Source 3/ })).toHaveCount(0);
  await expect(reply.getByRole("link", { name: "made-up.example" })).toBeVisible();
  await expect(reply.getByText("[n]")).toHaveCount(0);
  await expect(reply.getByRole("list", { name: "Sources" }).getByRole("listitem")).toHaveCount(2);
});
