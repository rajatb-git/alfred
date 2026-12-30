import type { BillsState } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import type { Db } from "../db/client";
import { allMailClients } from "../icloud/client";
import { todayIn } from "../manuals/upkeep";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { type BillSettings, checkBills } from "./check";
import { getBill, keepBill, listBills, markPaid, totalOf, undoPaid } from "./store";

const saveSchema = z.object({ enabled: z.boolean(), timezone: z.string().max(80) });
const changeSchema = z.object({ paid: z.boolean().optional(), hidden: z.boolean().optional() });

async function state(db: Db): Promise<BillsState> {
  const settings = await getSetting<BillSettings>(db, SETTING.bills);
  const bills = await listBills(db, todayIn(settings?.timezone ?? "UTC"));
  return {
    enabled: settings?.enabled ?? false,
    checkedAt: settings?.checkedAt ?? null,
    error: settings?.error ?? null,
    bills,
    total: totalOf(bills),
  };
}

export const billRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/bills", async (c) => c.json(await state(s.db)));

  app.put("/api/bills", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid settings" }, 400);
    const { enabled, timezone } = parsed.data;
    if (enabled && (await allMailClients()).length === 0) {
      return c.json(
        { error: "Connect a Google account or iCloud Mail first, so Alfred can read your mail." },
        400,
      );
    }
    const settings: BillSettings = {
      enabled,
      timezone: safeTimezone(timezone),
      since: new Date().toISOString(),
      checkedAt: null,
      error: null,
    };
    await setSetting(s.db, SETTING.bills, settings);
    // The first look reads months of emails, so it carries on after this answers.
    if (enabled) void checkBills(s.db);
    return c.json(await state(s.db));
  });

  app.post("/api/bills/check", async (c) => {
    await checkBills(s.db);
    return c.json(await state(s.db));
  });

  app.patch("/api/bills/:id", async (c) => {
    const parsed = changeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say what to change." }, 400);
    const bill = await getBill(s.db, c.req.param("id"));
    if (!bill) return c.json({ error: "No such bill" }, 404);
    const { paid, hidden } = parsed.data;
    const settings = await getSetting<BillSettings>(s.db, SETTING.bills);
    if (paid) await markPaid(s.db, bill, todayIn(settings?.timezone ?? "UTC"));
    // Another email since, or another tap, leaves nothing to undo.
    else if (paid === false && bill.beforePaid) await undoPaid(s.db, bill);
    else if (hidden !== undefined) await keepBill(s.db, { ...bill, hidden });
    return c.json(await state(s.db));
  });
};
