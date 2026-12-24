import type { McpServerRecord, McpServerStatus } from "@alfred/shared";
import { auth } from "@modelcontextprotocol/client";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { randomToken } from "../lib/ids";
import { mcpFetch } from "./http";
import { importInput, planImport } from "./import-file";
import { mcpManager } from "./manager";
import { MCP_CALLBACK, mcpRedirectUri, oauthProvider, SIGN_IN_TTL_MS } from "./oauth";
import {
  createServer,
  getServer,
  listServers,
  McpStoreError,
  oauthFor,
  removeServer,
  saveOAuth,
  updateServer,
} from "./store";

const name = z.string().trim().min(1, "Give it a name.").max(40);
const url = z.string().trim().min(1, "Add the address.").max(500);
const token = z.string().trim().max(4096);
const approval = z.enum(["ask-actions", "never", "always"]);

const createSchema = z.object({ name, url, token: token.optional() });

const patchSchema = z.object({
  name: name.optional(),
  url: url.optional(),
  token: token.nullable().optional(),
  enabled: z.boolean().optional(),
  approval: approval.optional(),
  toolOverrides: z.record(z.string().max(128), z.enum(["ask", "auto"])).optional(),
});

const firstIssue = (error: z.ZodError) =>
  error.issues[0]?.message ?? "Check the form and try again.";

const connectionsUrl = (params: Record<string, string>) =>
  `/settings/connections?${new URLSearchParams(params).toString()}`;

export const mcpRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/mcp/servers", async (c) => c.json(await listServers(s.db)));

  app.post("/api/mcp/servers", async (c) => {
    const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
    let server: McpServerRecord;
    try {
      server = await createServer(s.db, parsed.data);
    } catch (error) {
      if (error instanceof McpStoreError) return c.json({ error: error.message }, 400);
      throw error;
    }
    const status: McpServerStatus = await mcpManager().test(s.db, server.id);
    return c.json({ server, status }, 201);
  });

  // What an import that waits for approval would do, row by row, for its card.
  app.post("/api/mcp/servers/:id/import-plan", async (c) => {
    const input = importInput.safeParse(await c.req.json().catch(() => null));
    const server = await getServer(s.db, c.req.param("id"));
    if (!input.success || !server) return c.json({ error: "That import can't be shown." }, 400);
    const found = await planImport(
      server,
      (await mcpManager().tools(s.db, server)).tools,
      input.data,
    );
    return "problem" in found ? c.json({ error: found.problem }, 409) : c.json(found.plan);
  });

  app.patch("/api/mcp/servers/:id", async (c) => {
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
    try {
      const server = await updateServer(s.db, c.req.param("id"), parsed.data);
      if (!server) return c.json({ error: "That server isn't saved any more." }, 404);
      return c.json(server);
    } catch (error) {
      if (error instanceof McpStoreError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.delete("/api/mcp/servers/:id", async (c) => {
    const id = c.req.param("id");
    mcpManager().drop(id);
    if (!(await removeServer(s.db, id))) {
      return c.json({ error: "That server isn't saved any more." }, 404);
    }
    return c.body(null, 204);
  });

  app.post("/api/mcp/servers/:id/test", async (c) => {
    const id = c.req.param("id");
    if (!(await getServer(s.db, id))) {
      return c.json({ error: "That server isn't saved any more." }, 404);
    }
    return c.json(await mcpManager().test(s.db, id));
  });

  // Starts signing in to a server that uses OAuth, such as Robinhood's: Alfred registers
  // itself with the server, then the browser goes to the server's own sign-in page.
  app.post("/api/mcp/servers/:id/sign-in", async (c) => {
    const id = c.req.param("id");
    const server = await getServer(s.db, id);
    if (!server) return c.json({ error: "That server isn't saved any more." }, 404);
    const redirectUrl = mcpRedirectUri(s.config, c.req.header("host"));
    // The state names the server, so the callback knows which sign-in came back.
    const state = `${id}.${randomToken(24)}`;
    // Signing in again starts afresh, so the server's page is asked rather than old tokens.
    const { tokens: _, pending: __, ...kept } = await oauthFor(s.db, id);
    await saveOAuth(s.db, id, kept);
    mcpManager().drop(id);
    const { provider, authorizationUrl } = oauthProvider(s.db, id, redirectUrl, state);
    try {
      await auth(provider, { serverUrl: server.url, fetchFn: mcpFetch });
    } catch (error) {
      const reason = (error as Error).message || "it gave no reason";
      return c.json({ error: `${server.name} didn't let Alfred sign in: ${reason}` }, 400);
    }
    const url = authorizationUrl();
    if (!url) return c.json({ error: `${server.name} has no sign-in page to send you to.` }, 400);
    return c.json({ url: url.href });
  });

  // Behind the session guard: only the signed-in owner can finish a sign-in.
  app.get(MCP_CALLBACK, async (c) => {
    const { code, state, error, iss } = c.req.query();
    const id = state?.split(".")[0];
    const server = id ? await getServer(s.db, id) : undefined;
    if (!id || !server) {
      return c.redirect(connectionsUrl({ error: "That sign-in isn't for a saved server." }));
    }
    if (error) {
      const said = error === "access_denied" ? "Signing in was cancelled." : `It said: ${error}`;
      return c.redirect(connectionsUrl({ error: `${server.name}: ${said}` }));
    }
    const saved = await oauthFor(s.db, id);
    const pending = saved.pending;
    if (!code || !pending || pending.state !== state || !saved.redirectUrl) {
      return c.redirect(connectionsUrl({ error: `Sign in to ${server.name} again.` }));
    }
    if (Date.now() - pending.startedAt > SIGN_IN_TTL_MS) {
      return c.redirect(connectionsUrl({ error: "That sign-in took too long. Sign in again." }));
    }
    const { provider } = oauthProvider(s.db, id, saved.redirectUrl, state);
    try {
      await auth(provider, {
        serverUrl: server.url,
        authorizationCode: code,
        iss,
        fetchFn: mcpFetch,
      });
    } catch (failure) {
      const reason = (failure as Error).message || "it gave no reason";
      return c.redirect(
        connectionsUrl({ error: `${server.name} didn't sign Alfred in: ${reason}` }),
      );
    } finally {
      const { pending: _, ...rest } = await oauthFor(s.db, id);
      await saveOAuth(s.db, id, rest);
    }
    mcpManager().drop(id);
    return c.redirect(connectionsUrl({ signedIn: server.name }));
  });
};
