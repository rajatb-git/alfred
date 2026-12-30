import { expect, test } from "@playwright/test";
import { send, signIn } from "./helpers";

// The pretend TMDB has a series with an episode from yesterday, one that has ended, and some films.

test("keeps what they watch, says what's next, and suggests what they may like", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("button", { name: "What to watch" }).click();
  await expect(page).toHaveURL(/\/shows$/);
  await page.getByRole("link", { name: "Add a TMDB key" }).click();
  await page.getByRole("button", { name: /^Films and series/ }).click();
  await page.getByRole("button", { name: "Add a TMDB key" }).click();
  await page.getByLabel("TMDB key").fill("wrong");
  await page.getByRole("button", { name: "Save key" }).click();
  await expect(page.getByRole("alert")).toContainText("the long one");
  await page.getByLabel("TMDB key").fill("good-key");
  await page.getByRole("button", { name: "Save key" }).click();
  await expect(page.getByText("A TMDB key is saved.")).toBeVisible();

  await page.goto("/shows");
  await expect(page.getByText(/^Add a few you've seen/)).toBeVisible();
  const search = page.getByLabel("Add a film or series");
  await search.fill("harbour");
  await page.getByRole("button", { name: "Watching: Harbour Lights, 2024" }).click();
  const rowOf = (title: string) =>
    page.getByRole("listitem").filter({
      has: page.getByRole("button", { name: `${title}, change or see more` }),
    });
  const row = rowOf("Harbour Lights");
  await expect(row).toContainText("Season 1, episode 1 is next. 12 episodes are waiting");
  await row.getByRole("button", { name: "Seen episode 1" }).click();
  await expect(row).toContainText("Season 1, episode 2 is next. 11 episodes are waiting");

  // From where they really are, to all that's out.
  await row.getByRole("button", { name: "Harbour Lights, change or see more" }).click();
  await row.getByLabel("Season I've seen").fill("2");
  await row.getByLabel("Up to episode").fill("3");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("Season 2, episode 4 is next. It's the only one waiting");
  await row.getByRole("button", { name: "Seen episode 4" }).click();
  await expect(page.getByRole("heading", { name: "Up to date" })).toBeVisible();
  await expect(row).toContainText("Season 2, episode 5 comes");

  // Others than these, until there are none left.
  await expect(page.getByRole("button", { name: "Want to watch Saltmarsh" })).toBeVisible();
  await page.getByRole("button", { name: "Show me others" }).click();
  await expect(page.getByText(/^That's all for now/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Want to watch Saltmarsh" })).toHaveCount(0);
  await page.getByRole("button", { name: "Start again" }).click();

  // What's suggested goes on the list, or away for good.
  await page.getByRole("button", { name: "Don't suggest The Long Winter" }).click();
  await expect(page.getByRole("button", { name: "Want to watch The Long Winter" })).toHaveCount(0);
  await expect(page.getByText(/Because you picked Harbour Lights/)).toBeVisible();
  await page.getByRole("button", { name: "Want to watch Saltmarsh" }).click();
  const wanted = rowOf("Saltmarsh");
  await expect(wanted).toContainText("One season is out, on Hulu.");
  await expect(wanted.getByRole("button", { name: "Started it" })).toBeVisible();

  await page.getByRole("button", { name: /^Your streaming services/ }).click();
  await page.getByRole("button", { name: "Hulu", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Your streaming services Hulu/ })).toBeVisible();

  await search.fill("paper");
  await page.getByRole("button", { name: "Seen: Paper Moons, 2023" }).click();
  await page.getByRole("button", { name: /^Seen or stopped/ }).click();
  const film = rowOf("Paper Moons");
  await film.getByRole("button", { name: "Loved it" }).first().click();
  await expect(page.getByText("Because you loved Paper Moons.")).toBeVisible();

  // Pressed by mistake: undone at once, or put right later.
  await search.fill("northbound");
  await page.getByRole("button", { name: /^Want to watch: Northbound/ }).click();
  const unseen = rowOf("Northbound");
  // The old row takes a moment to slide out.
  const says = (text: string) => expect(unseen.filter({ hasText: text })).toHaveCount(1);
  await unseen.getByRole("button", { name: "Seen it", exact: true }).click();
  await says("You've seen it.");
  const said = page.getByRole("listitem").filter({ hasText: "Moved Northbound to Seen" });
  await said.getByRole("button", { name: "Undo" }).click();
  await says("It comes out");
  await expect(unseen).toHaveCount(1);
  await unseen.getByRole("button", { name: "Seen it", exact: true }).click();
  await unseen.getByRole("button", { name: "Haven't seen it" }).click();
  await says("It comes out");

  await page.goto("/");
  await send(page, "We finished season 1 of The Long Winter, loved it");
  const card = page.getByRole("region", { name: "Written down" });
  await expect(card).toContainText("Season 2, episode 1 is next. 12 episodes are waiting");
  await send(page, "What should we watch tonight?");
  await expect(page.getByRole("region", { name: "You may like" })).toContainText("The Clockmaker");
});
