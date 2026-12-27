import type { MoneyWeek } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { todayIn } from "../manuals/upkeep";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { NO_MONEY, readWeek, type SavedMoney } from "./week";

const switchSchema = z.object({ enabled: z.boolean(), timezone: z.string().max(80) });

export const moneyRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/money", async (c) => {
    const saved = (await getSetting<SavedMoney>(s.db, SETTING.money)) ?? NO_MONEY;
    const week = await readWeek(s.db, safeTimezone(c.req.query("timezone")));
    return c.json({ ...week, isOn: saved.enabled } satisfies MoneyWeek);
  });

  app.put("/api/money", async (c) => {
    const parsed = switchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say whether it's on." }, 400);
    const { enabled } = parsed.data;
    const timezone = safeTimezone(parsed.data.timezone);
    // Switched on during a Sunday, the page is already open: the first one comes next week.
    await setSetting(s.db, SETTING.money, { enabled, timezone, sentOn: todayIn(timezone) });
    return c.json({ isOn: enabled });
  });
};
