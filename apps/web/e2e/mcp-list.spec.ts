import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { createFakeMcpServer, type FakeMcpServer } from "../../server/src/testing/fake-mcp-server";
import { send, signIn } from "./helpers";

/** Runs a pretend MCP server on this machine, and connects Alfred to it. */
async function connect(page: Page, name: string, server: FakeMcpServer) {
  const http = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const answer = await server.fetch(`http://127.0.0.1${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      ...(parts.length ? { body: Buffer.concat(parts) } : {}),
    });
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  const id = await page.evaluate(
    async (body) => {
      const res = await fetch("/api/mcp/servers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return (await res.json()).server.id as string;
    },
    { name, url },
  );
  return async () => {
    await page.evaluate((id) => fetch(`/api/mcp/servers/${id}`, { method: "DELETE" }), id);
    http.close();
  };
}

test("records a whole sheet with one approval, every row shown first", async ({ page }) => {
  const notebook = createFakeMcpServer();
  await signIn(page);
  const disconnect = await connect(page, "Notebook", notebook);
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

  await disconnect();
});

test("imports a brokerage's file from one card, with what can't go in shown first", async ({
  page,
}) => {
  const dashboard = createFakeMcpServer({ dashboard: true });
  await signIn(page);
  const disconnect = await connect(page, "Portfolio dashboard", dashboard);
  await page.reload();
  const days = Array.from({ length: 28 }, (_, i) => String(i + 1).padStart(2, "0"));
  const rows = days.map((day) => `02/${day}/2026,YOU BOUGHT KODK,KODK,1,8.75`);
  const file = [
    "Run Date,Action,Symbol,Quantity,Price ($)",
    ...rows,
    "03/01/2026,YOU SOLD ELV,ELV,-3,330.1",
  ];
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add Attachment" }).click();
  await (await chooser).setFiles({
    name: "history.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(file.join("\n")),
  });
  await send(page, "This is the history for 2026, load these into portfolio dashboard");
  const card = page.getByRole("region", { name: "Import 28 transactions into RB Main" });
  const shown = card.getByRole("region", { name: "Every row" }).getByRole("row");
  await expect(shown).toHaveCount(30);
  await expect(shown.nth(1)).toContainText("Can't go in. The file only shows 0 held by then");
  expect(dashboard.imported).toEqual([]);
  await card.getByRole("button", { name: "Import", exact: true }).click();
  await expect(card.or(page.getByRole("region", { name: "Import a file" }))).toContainText(
    "28 transactions are now in RB Main",
  );
  expect(dashboard.imported).toHaveLength(28);
  await disconnect();
});
