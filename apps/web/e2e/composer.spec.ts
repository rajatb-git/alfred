import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

test("a new chat greets the owner and offers starting points", async ({ page }) => {
  await signIn(page);
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ }),
  ).toBeVisible();
  // With no Google account yet, the welcome says where to connect one.
  await expect(page.getByRole("button", { name: "Connect Google" })).toBeVisible();
  await page.getByRole("button", { name: /Research a question/ }).click();
  // Suggestions fill the box and wait for the owner, rather than sending.
  await expect(composer(page)).toHaveValue("Research this and cite your sources: ");
  await expect(composer(page)).toBeFocused();
});

test("the model picker shows the model, its size facts and what it can do", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: /^Model: Fake Model/ }).click();
  const option = page.getByRole("option", { name: /Fake Model/ });
  await expect(option).toContainText("Default");
  await expect(option).toContainText("32K context");
  await expect(option.getByText("Sees images")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(option).toHaveCount(0);

  // The keyboard moves through the list, starting at the model in use.
  const picker = page.getByRole("button", { name: /^Model: / });
  await picker.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-slot="command"]')).toBeFocused();
  await expect(option).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(option).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Enter");
  await expect(picker).not.toHaveAccessibleName(/^Model: Fake Model\./);
  await picker.click();
  await page.getByRole("option", { name: /Fake Model/ }).click();
  await expect(picker).toHaveAccessibleName(/^Model: Fake Model\./);
});

test("slash commands fill the box, never send, and only open at the start", async ({ page }) => {
  await signIn(page);
  const box = composer(page);
  await box.pressSequentially("/rem");
  const shortcuts = page.getByRole("listbox", { name: "Shortcuts" });
  await expect(shortcuts.getByRole("option")).toHaveText([/\/remember/]);
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("Remember that ");

  await box.fill("");
  await box.pressSequentially("this and/or that");
  await expect(shortcuts).toHaveCount(0);

  await box.fill("");
  await box.pressSequentially("/nothing");
  await expect(shortcuts).toContainText("No shortcut by that name");

  await box.fill("");
  await send(page, "Something to sum up");
  await expect(page.getByText("You said: Something to sum up.")).toBeVisible();
  await box.pressSequentially("/summ");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue(/^Summarize this conversation/);
  await expect(page.locator('[data-role="user"]', { hasText: "Summarize" })).toHaveCount(0);
  await box.fill("");
});

test("switching a tool off leaves it out of the next message", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: /^Tools:/ }).click();
  await page.getByRole("switch", { name: "Web" }).click();
  await expect(page.getByRole("button", { name: /^Tools: \d+ of \d+ tools on/ })).toBeVisible();
  await page.keyboard.press("Escape");

  const request = page.waitForRequest(
    (r) => r.url().endsWith("/api/chat") && r.method() === "POST",
  );
  await send(page, "Hello there");
  const body = (await request).postDataJSON() as { toolsets: string[] };
  expect(body.toolsets).not.toContain("web");
  expect(body.toolsets).toContain("memory");
});

test("the up arrow brings back the last message sent", async ({ page }) => {
  await signIn(page);
  await send(page, "Hello again Alfred");
  await expect(page.getByText("Hello again Alfred").first()).toBeVisible();
  const box = composer(page);
  await expect(box).toHaveValue("");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Hello again Alfred");
});

test("an unsent message stays with its chat, through switching chats and a reload", async ({
  page,
}) => {
  await signIn(page);
  // Its own title, so a repeat run doesn't open an earlier chat of the same name.
  const tag = String(Date.now()).slice(-6);
  await send(page, `Sketch shed ${tag} garden`);
  await expect(page.getByText(`You said: Sketch shed ${tag} garden.`)).toBeVisible();
  const chat = page.getByRole("button", { name: `About Sketch shed ${tag}`, exact: true });
  await expect(chat).toBeVisible();
  await composer(page).fill("Half a thought about paint");

  await page.keyboard.press("Control+Shift+O");
  await expect(composer(page)).toHaveValue("");
  await composer(page).fill("An idea for a new chat");
  await chat.click();
  await expect(composer(page)).toHaveValue("Half a thought about paint");

  // A reload opens the same chat, with its own unsent text.
  await page.reload();
  await expect(composer(page)).toHaveValue("Half a thought about paint");
  await page.keyboard.press("Control+Shift+O");
  await expect(composer(page)).toHaveValue("An idea for a new chat");
  await page.getByRole("button", { name: `About Sketch shed ${tag}`, exact: true }).click();
  await expect(composer(page)).toHaveValue("Half a thought about paint");

  // Once sent, it's gone from the box for good.
  await composer(page).press("Enter");
  await expect(page.getByText("You said: Half a thought about paint.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: `About Sketch shed ${tag}`, exact: true }).click();
  await expect(page.getByText("You said: Half a thought about paint.")).toBeVisible();
  await expect(composer(page)).toHaveValue("");
});

test("each chat keeps the model that answered it", async ({ page }) => {
  await signIn(page);
  const picker = page.getByRole("button", { name: /^Model: / });
  await send(page, "Usual model for this one");
  await expect(page.getByText("You said: Usual model for this one.")).toBeVisible();

  await page.getByRole("button", { name: "New chat" }).first().click();
  await picker.click();
  await page.getByRole("option", { name: /Spare Model/ }).click();
  await send(page, "Spare model for this one");
  await expect(page.getByRole("button", { name: /^Spare Model, / })).toBeVisible();

  const chats = page.getByRole("complementary");
  await chats.getByRole("button", { name: /^About Usual model/ }).click();
  await expect(page.getByText("You said: Usual model for this one.")).toBeVisible();
  await expect(picker).toHaveAccessibleName(/^Model: Fake Model/);
  await chats.getByRole("button", { name: /^About Spare model/ }).click();
  await expect(picker).toHaveAccessibleName(/^Model: Spare Model/);
  await chats.getByRole("button", { name: "New chat", exact: true }).click();
  await expect(picker).toHaveAccessibleName(/^Model: Fake Model/);
});

test("a model with a long name leaves Send on a phone's screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route("**/api/models", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.models[0].name = "a-model-with-a-long-name:70b-instruct-q4";
    await route.fulfill({ response, json: body });
  });
  await signIn(page);
  await expect(page.getByRole("button", { name: /^Model: a-model-with/ })).toBeVisible();
  await composer(page).fill("Good evening");
  await expect(page.getByRole("button", { name: "Send message" })).toBeInViewport({ ratio: 1 });
});
