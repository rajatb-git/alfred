import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { composer, send, signIn } from "./helpers";

test("a reply whose connection is cut still arrives, by itself", async ({ page, baseURL }) => {
  // Stands in for a proxy that hangs up part way through a reply.
  let cut = true;
  const proxy = createServer((req, res) => {
    const { hostname, port } = new URL(baseURL!);
    const onward = request(
      { hostname, port, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
        if (req.url === "/api/chat" && cut) setTimeout(() => res.destroy(), 700);
      },
    );
    onward.on("error", () => res.destroy());
    req.pipe(onward);
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  const { port } = proxy.address() as AddressInfo;
  await page.goto(baseURL!);
  await signIn(page);
  await page.goto(`http://127.0.0.1:${port}/`);
  await send(page, "Write it slowly over a bad line");
  await expect(page.getByText(/Alfred is still writing this reply/)).toBeVisible();
  cut = false;
  await expect(page.getByText(/^word0 .* word119$/)).toBeVisible();
  proxy.closeAllConnections();
  proxy.close();
});

test("a message sent without a connection stays, and goes when it's back", async ({
  page,
  context,
}) => {
  await signIn(page);
  const retry = page.getByRole("button", { name: "Try again" });
  // First in a new chat, which the server hasn't heard of, and then in the same one.
  for (const text of ["Hello from the tunnel", "And another from the tunnel"]) {
    await context.setOffline(true);
    await send(page, text);
    await expect(page.getByText(/^This didn't get to Alfred/)).toBeVisible();
    await expect(page.getByText(/still writing this reply/)).toBeHidden();
    await context.setOffline(false);
    // Longer than it takes to look whether he's there again.
    await page.waitForTimeout(4000);
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await retry.last().click();
    await expect(page.getByText(`You said: ${text}`)).toBeVisible();
  }
  await page.reload();
  await expect(page.getByText("Hello from the tunnel", { exact: true })).toBeVisible();
  await expect(page.getByText("You said: And another from the tunnel")).toBeVisible();
  await expect(composer(page)).toHaveValue("");

  // The page closed before he could be reached: it's back in the box.
  await context.setOffline(true);
  await send(page, "Never mind the tunnel");
  await expect(page.getByText(/^This didn't get to Alfred/)).toBeVisible();
  await context.setOffline(false);
  await page.reload();
  await expect(composer(page)).toHaveValue("Never mind the tunnel");
});

test("says that an answer was cut off when the chat is opened again", async ({ page }) => {
  await signIn(page);
  const id = await page.evaluate(async () => {
    const post = (url: string, body: unknown) =>
      fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const { id } = await (await post("/api/threads", { title: "Cut off" })).json();
    const add = (message: string, parent_id: string | null, content: unknown) =>
      post(`/api/threads/${id}/messages`, { id: message, parent_id, format: "ai-sdk/v6", content });
    const text = (words: string) => [{ type: "text", text: words }];
    await add("q", null, { role: "user", parts: text("Tell me about boats") });
    await add("a", "q", {
      role: "assistant",
      parts: text("Boats come in three kinds, and the first"),
      metadata: { modelId: "fake-model:latest", createdAt: Date.now() },
    });
    return id;
  });
  await page.goto(`/chat/${id}`);
  await expect(page.getByText(/^This answer was cut off\./)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("You said: Tell me about boats")).toBeVisible();
  await expect(page.getByText(/^This answer was cut off\./)).toBeHidden();
});
