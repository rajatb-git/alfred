import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

test("a finished reply shows its model and pace, with the counts on hover", async ({ page }) => {
  await signIn(page);
  await send(page, "Time this reply please");
  const timing = page.getByRole("button", { name: /^Fake Model, \d+(\.\d)?s/ });
  await expect(timing).toBeVisible();
  // Follow-up suggestions can arrive and scroll the chat just as the pointer lands, moving
  // the button out from under it, so hover again until the card shows.
  await expect(async () => {
    await timing.hover();
    await expect(page.getByText("Wrote")).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await expect(page.getByText(/\d+ tokens/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Read aloud" })).toBeVisible();
});

test("code in a reply is coloured, and maths is typeset", async ({ page }) => {
  await signIn(page);
  await send(page, "Show me some markdown please");
  const reply = page.locator('[data-role="assistant"]').last();
  const code = reply.locator("pre.shiki");
  await expect(code).toContainText("const greet");
  // Shiki colours each token with its own span.
  expect(await code.locator("span[style*='color']").count()).toBeGreaterThan(3);
  // The block names its language once, and each copy button says what it copies.
  await expect(reply.getByText("ts", { exact: true })).toHaveCount(1);
  await expect(
    reply.getByRole("button", { name: /^Copy ts code starting const greet/ }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy reply" })).toBeVisible();
  // Maths in \( \) and in single dollars is typeset, and a price is left alone.
  await expect(reply.locator(".katex")).toHaveCount(2);
  await expect(reply.getByText("\\(")).toHaveCount(0);
  await expect(reply.getByText("and a price: $5.")).toBeVisible();
});

test("read aloud says so when the browser has no voice to read with", async ({ page }) => {
  await page.addInitScript(() => {
    window.speechSynthesis.getVoices = () => [];
  });
  await signIn(page);
  await send(page, "Something to hear");
  await expect(page.getByText("You said: Something to hear.")).toBeVisible();
  await page.getByRole("button", { name: "Read aloud" }).click();
  await expect(page.getByText("This browser has no voice to read aloud with")).toBeVisible();
});

test("thinking with Think off says so, without the raw tag", async ({ page }) => {
  await signIn(page);
  await send(page, "a stubborn question");
  const reply = page.locator('[data-role="assistant"]').last();
  await expect(reply.getByText("Thought about it anyway.")).toBeVisible();
  const trigger = reply.getByRole("button", {
    name: /Reasoning \(this model thinks even with Think off\)/,
  });
  await trigger.click();
  await expect(reply.getByText("This model thinks whatever the switch says.")).toBeVisible();
  await expect(reply.getByText("<think>")).toHaveCount(0);
});

test("a reply that only thought says no answer came back", async ({ page }) => {
  await signIn(page);
  await send(page, "Got lost in thought there");
  const reply = page.locator('[data-role="assistant"]').last();
  await expect(reply.getByText("No answer came back")).toBeVisible();
  await expect(reply.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a tool call the model writes out says nothing was done", async ({ page }) => {
  await signIn(page);
  await send(page, "write it out please");
  const reply = page.locator('[data-role="assistant"]').last();
  await expect(
    reply.getByText(/wrote out a call to gmail_send instead of making it/),
  ).toBeVisible();
  await expect(reply.getByText(/tool_call/)).toHaveCount(0);
});

test("messages say who wrote them, and earlier replies' actions can be reached", async ({
  page,
}) => {
  await signIn(page);
  await send(page, "first question");
  await expect(page.locator('[data-role="assistant"]')).toHaveCount(1);
  await send(page, "second question");
  await expect(page.locator('[data-role="assistant"]')).toHaveCount(2);
  const firstReply = page.locator('[data-role="assistant"]').first();
  await expect(firstReply.getByText("Alfred said:")).toBeAttached();
  await expect(page.locator('[data-role="user"]').first().getByText("You said:")).toBeAttached();
  const copy = firstReply.getByRole("button", { name: "Copy reply" });
  await copy.focus();
  await expect(copy).toBeFocused();
  await expect(copy).toBeVisible();
});

test("a reply that takes a while to start says what it's waiting for", async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await send(page, "Please take your time");
  await expect(page.getByText(/^Waiting for Fake Model to answer, \d+ s$/)).toBeVisible();
  await page.clock.fastForward(15_000);
  await expect(page.getByText(/loads into memory first/)).toBeVisible();
  await expect(page.getByText("Sorry to keep you waiting. Here I am.")).toBeVisible();
  await expect(page.getByText(/Waiting for Fake Model/)).toHaveCount(0);
});

test("messages sent while Alfred answers wait their turn, and can be taken back", async ({
  page,
}) => {
  await signIn(page);
  await send(page, "Give me a slow answer");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await send(page, "Then this one");
  await send(page, "Never mind this");
  const waiting = page.getByRole("list", { name: "Waiting to send" });
  await expect(waiting.getByRole("listitem")).toHaveCount(2);
  await waiting
    .getByRole("listitem")
    .filter({ hasText: "Never mind this" })
    .getByRole("button", { name: "Take it back" })
    .click();
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  // Taken back into the box, to change or send again.
  await expect(composer(page)).toHaveValue("Never mind this");

  await expect(page.getByText("You said: Then this one.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("word119")).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(page.getByText("You said: Never mind this.")).toHaveCount(0);
});

test("after a stop, waiting messages hold until the next one is sent", async ({ page }) => {
  await signIn(page);
  await send(page, "Another slow answer");
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
  await send(page, "Then the weather");
  await page.getByRole("button", { name: "Stop generating" }).click();
  await expect(page.getByText("You stopped the answer, so these wait.")).toBeVisible();
  await expect(page.getByText("You said: Then the weather.")).toHaveCount(0);

  await send(page, "And the news");
  await expect(page.getByText("You said: Then the weather.")).toBeVisible();
  await expect(page.getByText("You said: And the news.")).toBeVisible();
  // The slow answer stopped part way.
  await expect(page.getByText("word119")).toHaveCount(0);
});

test("editing a message makes a second version, and both stay after a reload", async ({ page }) => {
  await signIn(page);
  await send(page, "Plan the picnic for Saturday");
  await expect(page.getByText("You said: Plan the picnic for Saturday.")).toBeVisible();

  await page.getByText("Plan the picnic for Saturday", { exact: true }).hover();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.locator(".aui-edit-composer-input").fill("Plan the picnic for Sunday");
  await page.getByRole("button", { name: "Update" }).click();
  await expect(page.getByText("You said: Plan the picnic for Sunday.")).toBeVisible();
  await expect(page.getByText("You said: Plan the picnic for Saturday.")).toBeHidden();
  await expect(page.getByText("2 / 2")).toBeVisible();

  await page.getByRole("button", { name: "Previous" }).click();
  await expect(page.getByText("You said: Plan the picnic for Saturday.")).toBeVisible();
  await expect(page.getByText("1 / 2")).toBeVisible();

  // After a reload the chat opens on the newest version, with the other still there.
  await page.reload();
  await page.getByRole("button", { name: "About Plan the picnic", exact: true }).click();
  await expect(page.getByText("You said: Plan the picnic for Sunday.")).toBeVisible();
  await expect(page.getByText("2 / 2")).toBeVisible();
  await page.getByRole("button", { name: "Previous" }).click();
  await expect(page.getByText("You said: Plan the picnic for Saturday.")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("chats fit the screen, and the chat list opens from the corner", async ({ page }) => {
    await signIn(page);
    await send(page, "Remind me what a phone screen looks like");
    await expect(
      page.getByText("You said: Remind me what a phone screen looks like."),
    ).toBeVisible();
    // Nothing runs off the side of the screen.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: "Open chats" }).click();
    const list = page.getByRole("dialog", { name: "Chats" });
    // A phone has no keyboard, so no shortcut is shown on the search button.
    const search = list.getByRole("button", { name: "Search chats and commands" });
    await expect(search).toBeVisible();
    await expect(search.locator("kbd")).toBeHidden();
    await list.getByRole("button", { name: "About Remind me what", exact: true }).click();
    await expect(list).toBeHidden();
    await expect(
      page.getByText("You said: Remind me what a phone screen looks like."),
    ).toBeVisible();
    await expect(composer(page)).toBeVisible();
  });

  test("the back button closes the chat list and stays on the chat", async ({ page }) => {
    await signIn(page);
    await send(page, "Stay here when I go back");
    await expect(page.getByText("You said: Stay here when I go back.")).toBeVisible();
    const address = page.url();
    // The browser takes Escape for the phone's back button. The list closes on that key by itself,
    // so it's kept from the page here.
    await page.evaluate(() =>
      window.addEventListener("keydown", (event) => event.stopImmediatePropagation(), true),
    );
    await page.getByRole("button", { name: "Open chats" }).click();
    const list = page.getByRole("dialog", { name: "Chats" });
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    expect(page.url()).toBe(address);
    await expect(page.getByText("You said: Stay here when I go back.")).toBeVisible();
  });

  test("a chat opens at its last message", async ({ page }) => {
    await signIn(page);
    await send(page, "A slow first answer for the phone");
    await expect(page.getByText(/word119/)).toBeVisible({ timeout: 20_000 });
    await send(page, "Another slow answer for the phone");
    await expect(page.getByText(/word119/).nth(1)).toBeVisible({ timeout: 20_000 });
    const address = page.url();
    await page.goto("/");
    await page.goto(address);
    await expect(page.getByText(/word119/).nth(1)).toBeAttached();
    const viewport = page.locator('[data-slot="aui_thread-viewport"]');
    await expect
      .poll(() =>
        viewport.evaluate(
          (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
        ),
      )
      .toBeLessThanOrEqual(2);
  });
});

test("a reply that stops moving says the model may be stuck, and can be stopped", async ({
  page,
}) => {
  await page.clock.install();
  await signIn(page);
  await send(page, "Please get stuck on this one");
  await expect(page.getByText("Let me look into that")).toBeVisible();
  const note = page.getByText(/^Nothing new from Fake Model for/);
  await expect(note).toHaveCount(0);

  await page.clock.fastForward("01:40");
  await expect(note).toBeVisible();
  await page.getByRole("button", { name: "Stop this reply" }).click();
  await expect(note).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0);
});
