import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { todayIn } from "../manuals/upkeep";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { birthdaysState, switchBirthdays } from "./birthdays";
import { NO_BRIEF, readBrief, type SavedBrief } from "./brief";
import { leaveState, switchLeave } from "./leave";
import { watching } from "./watch";

const saveSchema = z.object({
  enabled: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Give a time, such as 07:00."),
  timezone: z.string().max(80),
});

const noticeSchema = z.object({ enabled: z.boolean(), timezone: z.string().max(80) });

export const briefRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/brief", async (c) =>
    c.json(await readBrief(s.db, safeTimezone(c.req.query("timezone")))),
  );

  // For the card on the new chat page, which asks again every minute while it's looked at.
  app.get("/api/watching", async (c) =>
    c.json(await watching(s.db, safeTimezone(c.req.query("timezone")))),
  );

  app.put("/api/brief", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]!.message }, 400);
    const { enabled, time } = parsed.data;
    const saved = (await getSetting<SavedBrief>(s.db, SETTING.brief)) ?? NO_BRIEF;
    const timezone = safeTimezone(parsed.data.timezone);
    // Switched on in the afternoon, the first one comes tomorrow.
    const now = new Date().toLocaleTimeString("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
    });
    const sentOn = time < now ? todayIn(timezone) : saved.sentOn;
    await setSetting(s.db, SETTING.brief, { ...saved, enabled, time, timezone, sentOn });
    return c.json({ enabled, time });
  });

  app.put("/api/brief/notices/:name", async (c) => {
    const parsed = noticeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say whether it's on." }, 400);
    const timezone = safeTimezone(parsed.data.timezone);
    const turn = c.req.param("name") === "leave" ? switchLeave : switchBirthdays;
    const problem = await turn(s.db, parsed.data.enabled, timezone);
    if (problem) return c.json({ error: problem }, 400);
    return c.json({ leave: await leaveState(s.db), birthdays: await birthdaysState(s.db) });
  });
};
