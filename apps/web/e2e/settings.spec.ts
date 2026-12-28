import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("settings pages: models, memory, appearance, sign-in and about", async ({ page }) => {
  await signIn(page);
  await page.keyboard.press("Control+,");
  const pages = page.getByRole("navigation", { name: "Settings pages" });
  await expect(pages.getByRole("button", { name: "Accounts" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Models: the fake model is installed and is where new chats start.
  await pages.getByRole("button", { name: "Models" }).click();
  await expect(page).toHaveURL(/\/settings\/models$/);
  await expect(page.getByText("Ollama is answering at")).toBeVisible();
  await expect(page.getByText("New chats use this")).toBeVisible();
  await expect(
    page.getByText(/Writes about \d+ tokens a second|No replies yet/).first(),
  ).toBeVisible();

  // Memory: add a fact, change it, forget it, and bring it back.
  await pages.getByRole("button", { name: "Memory" }).click();
  await page.getByLabel("Something for Alfred to remember").fill("My sister is called Maya");
  await page.getByRole("button", { name: "Remember" }).click();
  await expect(page.getByText("My sister is called Maya")).toBeVisible();
  await page.getByRole("button", { name: "Change “My sister is called Maya”" }).click();
  await page.getByLabel("Change this memory").fill("My sister Maya lives in Leeds");
  await page.getByRole("button", { name: "Save" }).click();
  // The settings panel only: the "Forgotten" toast repeats the fact.
  const fact = page.getByRole("dialog").getByText("My sister Maya lives in Leeds", { exact: true });
  await expect(fact).toBeVisible();
  await page.getByRole("button", { name: "Forget “My sister Maya lives in Leeds”" }).click();
  await expect(fact).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(fact).toBeVisible();

  // Appearance: the light theme takes effect at once.
  await pages.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: /^Light/ }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("radio", { name: /^Dark/ }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  // Sign-in: this browser is listed.
  await pages.getByRole("button", { name: "Sign-in" }).click();
  await expect(page.getByText("This browser")).toBeVisible();
  await page.getByRole("button", { name: "Change the password" }).click();
  await expect(page.getByLabel("Current password")).toBeVisible();

  // About: the version and the shortcuts.
  await pages.getByRole("button", { name: "About" }).click();
  await expect(page.getByText("Version", { exact: true })).toBeVisible();
  await expect(page.getByText("Search chats and commands")).toBeVisible();
});

test("an MCP server that signs people in: sign in on its page and come back", async ({ page }) => {
  // Alfred's MCP API stands in for a server like Robinhood's. Its sign-in page is played by a
  // link straight back to Settings, the way the server sends the browser home.
  const server = {
    id: "mcp_broker",
    name: "Robinhood",
    url: "https://agent.robinhood.com/mcp/trading",
    transport: "http",
    hasToken: false,
    enabled: true,
    approval: "never",
    toolOverrides: {},
    createdAt: "2026-12-19T10:00:00.000Z",
  };
  let signedIn = false;
  await page.route("**/api/mcp/servers", (route) => route.fulfill({ json: [server] }));
  await page.route("**/api/mcp/servers/mcp_broker/test", (route) =>
    route.fulfill({
      json: signedIn
        ? {
            id: server.id,
            ok: true,
            tools: [{ name: "place_order", rule: "ask" }],
            checkedAt: new Date().toISOString(),
          }
        : {
            id: server.id,
            ok: false,
            tools: [],
            error: "agent.robinhood.com wants you to sign in first.",
            needsSignIn: true,
            checkedAt: new Date().toISOString(),
          },
    }),
  );
  await page.route("**/api/mcp/servers/mcp_broker/sign-in", (route) => {
    signedIn = true;
    return route.fulfill({ json: { url: "/settings/connections?signedIn=Robinhood" } });
  });

  await signIn(page);
  await page.goto("/settings/connections");
  const row = page.getByRole("listitem", { name: "Robinhood" });
  await expect(row.getByText("Robinhood asks you to sign in on its own page.")).toBeVisible();
  await row.getByRole("button", { name: "Sign in to Robinhood" }).click();

  await expect(page.getByText("Signed in to Robinhood")).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/connections$/);
  await expect(row.getByRole("button", { name: "Sign in to Robinhood" })).toBeHidden();
  await expect(row.getByText("Nothing waits for your OK.")).toBeVisible();
});

test("the Ollama address can be changed in Settings, Models", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/models");
  const status = page.getByText(/^Ollama is answering at /);
  const original = ((await status.textContent()) ?? "").replace("Ollama is answering at ", "");

  await page.getByRole("button", { name: "Change address" }).click();
  await page.getByLabel("Ollama's address").fill("192.168.1.20");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Alfred now asks Ollama at http://192.168.1.20:11434")).toBeVisible();
  await expect(page.getByText("Ollama is answering at http://192.168.1.20:11434")).toBeVisible();

  // Put it back for the other tests, which share this server.
  await page.getByRole("button", { name: "Change address" }).click();
  await page.getByLabel("Ollama's address").fill(original);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`Ollama is answering at ${original}`)).toBeVisible();
});

test("the context size can be changed in Settings, Models", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/models");
  const size = page.getByLabel("Tokens of context");
  const original = await size.inputValue();
  await size.selectOption("65536");
  await expect(page.getByText("Alfred now asks for 65,536 tokens of context")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Tokens of context")).toHaveValue("65536");
  // Put it back for the other tests, which share this server.
  await page.getByLabel("Tokens of context").selectOption(original);
  await expect(page.getByLabel("Tokens of context")).toHaveValue(original);
});

test("Escape in a Settings form closes the form, and only then Settings", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/connections");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Connect an MCP server" }).click();
  const name = settings.getByLabel("Name");
  await name.fill("Half typed");
  await name.press("Escape");
  await expect(name).toBeHidden();
  await expect(settings).toBeVisible();
  // Focus goes back to the button that opened the form.
  await expect(settings.getByRole("button", { name: "Connect an MCP server" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  // Back to the message box, not lost on the page.
  await expect(page.getByRole("textbox", { name: "Message input" })).toBeFocused();
});

test("the keyboard moves through the theme choices, and memory keeps focus in place", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/settings/appearance");
  const settings = page.getByRole("dialog", { name: "Settings" });
  const themes = settings.getByRole("radiogroup", { name: "Theme" });
  const checked = themes.getByRole("radio", { checked: true });
  const first = await checked.getAttribute("data-theme");
  await checked.focus();
  await page.keyboard.press("ArrowRight");
  const moved = themes.getByRole("radio", { checked: true });
  await expect(moved).not.toHaveAttribute("data-theme", first ?? "");
  await expect(moved).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(themes.getByRole("radio", { checked: true })).toHaveAttribute(
    "data-theme",
    first ?? "",
  );

  await page.goto("/settings/memory");
  const add = settings.getByLabel("Something for Alfred to remember");
  for (const fact of ["I like long walks", "My cat is called Pip"]) {
    await add.fill(fact);
    await add.press("Enter");
    await expect(settings.getByText(fact)).toBeVisible();
  }
  const change = settings.getByRole("button", { name: "Change “I like long walks”" });
  await change.click();
  await page.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await settings.getByRole("button", { name: "Forget “I like long walks”" }).click();
  await expect(settings.getByText("I like long walks")).toBeHidden();
  await expect(page.locator(":focus")).toHaveCount(1);
  await expect(page.locator("body")).not.toBeFocused();
});

test("About says which changes are live", async ({ page }) => {
  await signIn(page);
  // The tests run from the source, and only a build knows its changes.
  await page.route("**/api/about", async (route) => {
    const about = await (await route.fetch()).json();
    const changes = [
      { version: "0.12.1", date: "2026-12-23", title: "Look for updates every ten minutes" },
      { version: "0.12.0", date: "2026-12-23", title: "One approval for a whole sheet" },
    ];
    const deployedAt = "2026-12-23T18:42:00Z";
    await route.fulfill({ json: { ...about, version: "0.12.1", changes, deployedAt } });
  });
  await page.goto("/settings/about");
  await expect(page.getByRole("definition").filter({ hasText: /^0\.12\.1$/ })).toBeVisible();
  await expect(page.getByText("One approval for a whole sheet")).toBeVisible();
  await expect(page.getByText(/^Dec 23, 2026, \d+:42/)).toBeVisible();
});

test("the check-up tries a model on pretend accounts, and lists what it got wrong", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/settings/models");
  await page.getByRole("button", { name: "Run the check-up" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Checking" })).toBeVisible();
  // The fake model knows only some of the requests.
  await expect(page.getByText(/got \d+ of 51 right/)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Should have: Says 441")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save the results" })).toBeVisible();
});

test("on a phone, settings are a list that opens each page and comes back", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open chats" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const list = page.getByRole("navigation", { name: "Settings pages" });
  // How each one stands shows in the list.
  await expect(list.getByRole("button", { name: /^Appearance (Dark|Light)/ })).toBeVisible();
  await list.getByRole("button", { name: /^Memory/ }).click();
  await expect(page.getByRole("heading", { name: "Memory" })).toBeVisible();
  await expect(list).toBeHidden();

  // Back with the button on the page, and with the phone's own.
  await page.getByRole("button", { name: "All settings" }).click();
  await expect(list).toBeVisible();
  await page.getByLabel("Find a setting").fill("plaid");
  await expect(list.getByRole("button")).toHaveCount(1);
  await list.getByRole("button", { name: /^Spending/ }).click();
  await expect(page.getByRole("heading", { name: "Spending" })).toBeVisible();
  await page.goBack();
  await expect(list).toBeVisible();

  // Closing from inside a page leaves the settings altogether.
  await list.getByRole("button", { name: /^Spending/ }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
