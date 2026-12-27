import type { PackagesState } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import type { Db } from "../db/client";
import { allMailClients } from "../icloud/client";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { checkPackages, type PackageSettings } from "./check";
import { listPackages, removePackage } from "./store";

const saveSchema = z.object({ enabled: z.boolean(), timezone: z.string().max(80) });

async function state(db: Db): Promise<PackagesState> {
  const settings = await getSetting<PackageSettings>(db, SETTING.packages);
  return {
    enabled: settings?.enabled ?? false,
    checkedAt: settings?.checkedAt ?? null,
    error: settings?.error ?? null,
    packages: await listPackages(db),
  };
}

export const packageRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/packages", async (c) => c.json(await state(s.db)));

  app.put("/api/packages", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid settings" }, 400);
    const { enabled, timezone } = parsed.data;
    if (enabled && (await allMailClients()).length === 0) {
      return c.json(
        { error: "Connect a Google account or iCloud Mail first, so Alfred can read your mail." },
        400,
      );
    }
    const settings: PackageSettings = {
      enabled,
      timezone: safeTimezone(timezone),
      since: new Date().toISOString(),
      checkedAt: null,
      error: null,
    };
    await setSetting(s.db, SETTING.packages, settings);
    // The first look reads two weeks of emails, so it carries on after this answers.
    if (enabled) void checkPackages(s.db);
    return c.json(await state(s.db));
  });

  app.post("/api/packages/check", async (c) => {
    await checkPackages(s.db);
    return c.json(await state(s.db));
  });

  app.delete("/api/packages/:id", async (c) => {
    const removed = await removePackage(s.db, c.req.param("id"));
    return removed ? c.body(null, 204) : c.json({ error: "No such package" }, 404);
  });
};
