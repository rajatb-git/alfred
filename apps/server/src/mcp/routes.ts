import type { McpServerRecord, McpServerStatus } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { mcpManager } from "./manager";
import {
  createServer,
  getServer,
  listServers,
  McpStoreError,
  removeServer,
  updateServer,
} from "./store";

const name = z.string().trim().min(1, "Give it a name.").max(40);
const url = z.string().trim().min(1, "Add the address.").max(500);
const token = z.string().trim().max(4096);
const approval = z.enum(["ask-actions", "never", "always"]);

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("home-assistant"),
    name: name.optional(),
    baseUrl: url,
    token: token.min(1, "Paste a long-lived access token from your Home Assistant profile."),
  }),
  z.object({ kind: z.literal("generic"), name, url, token: token.optional() }),
]);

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

export const mcpRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/mcp/servers", async (c) => c.json(await listServers(s.db)));

  app.post("/api/mcp/servers", async (c) => {
    const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
    const input = parsed.data;
    let server: McpServerRecord;
    try {
      server =
        input.kind === "home-assistant"
          ? await createServer(s.db, {
              kind: input.kind,
              name: input.name ?? "Home",
              url: input.baseUrl,
              token: input.token,
            })
          : await createServer(s.db, input);
    } catch (error) {
      if (error instanceof McpStoreError) return c.json({ error: error.message }, 400);
      throw error;
    }
    const status: McpServerStatus = await mcpManager().test(s.db, server.id);
    return c.json({ server, status }, 201);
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
};
