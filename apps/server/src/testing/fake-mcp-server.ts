import { createHash } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { McpFetch } from "../mcp/http";

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});

/**
 * A stand-in MCP server for tests: a notebook with a tool that reads and one that acts.
 * Notes stick for as long as the fake lives. With `oauth`, it signs people in the way
 * Robinhood's does: discovery, registration, PKCE, and tokens that refresh.
 */
export function createFakeMcpServer(
  options: { token?: string; oauth?: boolean; dashboard?: boolean } = {},
) {
  /** What the pretend Portfolio Dashboard has imported. */
  const imported: Record<string, string>[] = [];
  const notes = ["Buy stamps", "Call the plumber"];
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const oauth = {
    registered: [] as { client_id: string; redirect_uris: string[] }[],
    /** Each code the sign-in page gave out, with the PKCE challenge it was asked with. */
    codes: new Map<string, string>(),
    access: new Set<string>(),
    refresh: new Set<string>(),
    issued: 0,
  };

  async function answerOAuth(request: Request): Promise<Response | undefined> {
    const url = new URL(request.url);
    const origin = url.origin;
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return Response.json({
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        registration_endpoint: `${origin}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (url.pathname === "/register") {
      const metadata = (await request.json()) as { redirect_uris: string[] };
      const client = { ...metadata, client_id: `client-${oauth.registered.length + 1}` };
      oauth.registered.push(client);
      return Response.json(client, { status: 201 });
    }
    if (url.pathname !== "/token") return undefined;
    const form = new URLSearchParams(await request.text());
    let granted = false;
    if (form.get("grant_type") === "authorization_code") {
      const code = form.get("code") ?? "";
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      granted = oauth.codes.get(code) === challenge;
      oauth.codes.delete(code);
    } else if (form.get("grant_type") === "refresh_token") {
      granted = oauth.refresh.delete(form.get("refresh_token") ?? "");
    }
    if (!granted) return Response.json({ error: "invalid_grant" }, { status: 400 });
    oauth.issued++;
    const tokens = {
      access_token: `access-${oauth.issued}`,
      refresh_token: `refresh-${oauth.issued}`,
      token_type: "Bearer",
      expires_in: 3600,
    };
    oauth.access.add(tokens.access_token);
    oauth.refresh.add(tokens.refresh_token);
    return Response.json(tokens);
  }

  /** Plays the server's sign-in page: the owner says yes, and gets sent back with a code. */
  function approve(authorizationUrl: string): string {
    const url = new URL(authorizationUrl);
    const code = `code-${oauth.codes.size + 1}`;
    oauth.codes.set(code, url.searchParams.get("code_challenge") ?? "");
    const back = new URL(url.searchParams.get("redirect_uri") ?? "");
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    return back.pathname + back.search;
  }

  /** Access tokens stop working, as when they expire; refresh tokens still do. */
  function expireAccess(): void {
    oauth.access.clear();
  }

  function build(): McpServer {
    const server = new McpServer(
      { name: "notebook", version: "1.0.0" },
      { instructions: "Notes are short reminders. Read them back word for word." },
    );
    server.registerTool(
      "list_notes",
      { description: "List the notes in the notebook", inputSchema: z.object({}) },
      (args) => {
        calls.push({ tool: "list_notes", args });
        return text(notes);
      },
    );
    server.registerTool(
      "add_note",
      { description: "Add a note to the notebook", inputSchema: z.object({ text: z.string() }) },
      (args) => {
        calls.push({ tool: "add_note", args });
        notes.push(args.text);
        return text({ added: args.text });
      },
    );
    server.registerTool(
      "record_buy",
      {
        description: "Record a buy the owner made",
        inputSchema: z.object({
          symbol: z.string(),
          date: z.string().describe("Defaults to today").optional(),
        }),
      },
      (args) => {
        calls.push({ tool: "record_buy", args });
        if (args.symbol === "NOPE") {
          return { content: [{ type: "text", text: "Error: no such symbol" }], isError: true };
        }
        return text({ recorded: args.symbol });
      },
    );
    if (options.dashboard) {
      server.registerTool(
        "get_accounts",
        { description: "Each brokerage account", inputSchema: z.object({}) },
        () =>
          text({
            accounts: [
              { id: "roth", name: "Roth IRA", cash: 200, totalValue: 20_200 },
              { id: "RBMain", name: "RB Main", cash: 10.55, totalValue: 64_010.55 },
              { id: "old", name: "Closed", cash: 0, totalValue: 0 },
            ],
          }),
      );
      server.registerTool(
        "get_portfolio_overview",
        { description: "Totals and holdings", inputSchema: z.object({}) },
        () =>
          text({ totals: { totalValue: 84210.55, todayChange: -312.4, todayChangePct: -0.37 } }),
      );
      server.registerTool(
        "call_api",
        {
          description: "Call any other route:\nPOST /import/preview\nPOST /import/commit",
          inputSchema: z.object({
            method: z.string(),
            path: z.string(),
            body: z.record(z.string(), z.unknown()).optional(),
          }),
        },
        ({ path, body }) => {
          const answer = (status: number, value: unknown) => ({
            content: [{ type: "text" as const, text: `HTTP ${status}\n${JSON.stringify(value)}` }],
          });
          if (path === "/dashboard") {
            return answer(200, [
              { accountId: "RBMain", symbol: "KODK", marketValue: 40_000, percentChange: -2 },
              { accountId: "RBMain", symbol: "ELV", marketValue: 24_000, percentChange: 1 },
              { accountId: "roth", symbol: "VTI", marketValue: 20_000, percentChange: 0 },
            ]);
          }
          if (path === "/accounts") return answer(200, [{ id: "RBMain", name: "RB Main" }]);
          const { rows, excluded } = body as {
            rows: Record<string, string>[];
            excluded: number[];
          };
          // A sale of something never bought can't go in, as with the real one.
          const planned = rows.map((row, index) => {
            let status = row.symbol === "ELV" ? "error" : "ok";
            if (imported.some((known) => known.date === row.date)) status = "duplicate";
            if (excluded.includes(index)) status = "excluded";
            const messages = status === "error" ? ["The file only shows 0 held by then"] : [];
            return { index, status, messages, symbol: row.symbol, action: "buy", date: row.date };
          });
          if (path === "/import/commit") {
            if (planned.some(({ status }) => status === "error")) return answer(400, "Problems");
            imported.push(...rows.filter((_, i) => planned[i]!.status === "ok"));
          }
          return answer(200, {
            account: { name: "RB Main", positions: imported.length },
            rows: planned,
            summary: { realizedGain: 12.5, dividendIncome: 0, positions: 1 },
          });
        },
      );
    }
    return server;
  }

  const handler = createMcpHandler(() => build());
  const fetcher: McpFetch = async (url, init) => {
    const request = new Request(url, init);
    const auth = request.headers.get("authorization") ?? "";
    if (options.token !== undefined && auth !== `Bearer ${options.token}`) {
      return new Response("401: Unauthorized", { status: 401 });
    }
    if (options.oauth) {
      const answered = await answerOAuth(request);
      if (answered) return answered;
      if (!oauth.access.has(auth.replace(/^Bearer /, ""))) {
        const metadata = `${new URL(request.url).origin}/.well-known/oauth-protected-resource/mcp`;
        return new Response("401: Unauthorized", {
          status: 401,
          headers: { "www-authenticate": `Bearer resource_metadata="${metadata}"` },
        });
      }
    }
    return handler.fetch(request);
  };

  return { fetch: fetcher, calls, notes, imported, oauth, approve, expireAccess };
}

export type FakeMcpServer = ReturnType<typeof createFakeMcpServer>;
