import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { createFakeMcpServer } from "../../server/src/testing/fake-mcp-server";
import { send, signIn } from "./helpers";

test("records a whole sheet with one approval, every row shown first", async ({ page }) => {
  const notebook = createFakeMcpServer();
  const http = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const answer = await notebook.fetch(`http://127.0.0.1${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      ...(parts.length ? { body: Buffer.concat(parts) } : {}),
    });
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  await signIn(page);
  const id = await page.evaluate(async (url) => {
    const res = await fetch("/api/mcp/servers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Notebook", url }),
    });
    const made = await res.json();
    return (made.server ?? made).id as string;
  }, url);
  await page.reload();

  await send(page, "Record my sheet");
  const card = page.getByRole("region", { name: "Record buy: 40 in all" });
  const rows = card.getByRole("region", { name: "The whole list" }).getByRole("row");
  await expect(rows).toHaveCount(41);
  await expect(rows.nth(3)).toHaveText(/3\s*SYM3\s*2026-02-03/);
  expect(notebook.calls).toEqual([]);
  await card.getByRole("button", { name: "Run all 40" }).click();
  await expect(card.getByText("Did all 40")).toBeVisible();
  expect(notebook.calls.map((call) => call.args.symbol).slice(0, 2)).toEqual(["SYM1", "SYM2"]);
  expect(notebook.calls).toHaveLength(40);

  await page.evaluate((id) => fetch(`/api/mcp/servers/${id}`, { method: "DELETE" }), id);
  http.close();
});
