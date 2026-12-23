import type { CalendarEventView, EmailSummary, ReplyPreview } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { mapLimit } from "../lib/map-limit";
import { eventView, type GcalCalendar, type GcalEvent } from "./calendar/format";
import { CALENDAR } from "./calendar/tools";
import { getGoogleClient, googleErrorMessage } from "./client";
import { type GmailMessage, summarise } from "./gmail/format";
import { GMAIL, recipientsOf, replyContext } from "./gmail/tools";

/**
 * What an approval card needs to show exactly what a tool will do: who a reply goes to,
 * the event a change touches, and the emails a change applies to.
 */
export const googlePreviewRoutes: ProtectedRoutes = (app) => {
  // Who a new email will really go to, when it names people, for its card.
  app.post("/api/google/recipients", async (c) => {
    const people = z.union([z.string(), z.array(z.string())]);
    const parsed = z
      .object({ to: people, cc: people.optional(), bcc: people.optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say who it's for." }, 400);
    const who = await recipientsOf(parsed.data);
    return "problem" in who ? c.json({ error: who.problem }, 404) : c.json(who);
  });

  app.get("/api/google/reply-preview", async (c) => {
    const { threadId, account, replyAll } = c.req.query();
    if (!threadId) return c.json({ error: "Say which thread." }, 400);
    try {
      const client = await getGoogleClient(account || undefined);
      const {
        inReplyTo: _,
        references: __,
        ...preview
      } = await replyContext(client, threadId, replyAll === "true");
      return c.json(preview satisfies ReplyPreview);
    } catch (error) {
      return c.json({ error: googleErrorMessage(error) }, 502);
    }
  });

  app.get("/api/google/event", async (c) => {
    const { eventId, account, calendarId = "primary", tz } = c.req.query();
    if (!eventId) return c.json({ error: "Say which event." }, 400);
    try {
      const client = await getGoogleClient(account || undefined);
      const calendar = encodeURIComponent(calendarId);
      const [event, info] = await Promise.all([
        client.request<GcalEvent>(
          "GET",
          `${CALENDAR}/calendars/${calendar}/events/${encodeURIComponent(eventId)}`,
        ),
        client
          .request<GcalCalendar>("GET", `${CALENDAR}/users/me/calendarList/${calendar}`)
          .catch(() => undefined),
      ]);
      const view: CalendarEventView = eventView(
        event,
        client.account.email,
        { id: info?.id ?? calendarId, color: info?.backgroundColor },
        safeTimezone(tz),
      );
      return c.json(view);
    } catch (error) {
      return c.json({ error: googleErrorMessage(error) }, 502);
    }
  });

  app.get("/api/google/message-summaries", async (c) => {
    const { ids = "", account, tz } = c.req.query();
    const list = ids.split(",").filter(Boolean).slice(0, 25);
    if (!list.length) return c.json([]);
    try {
      const client = await getGoogleClient(account || undefined);
      const found = await mapLimit(list, 5, (id) =>
        client
          .request<GmailMessage>("GET", `${GMAIL}/messages/${encodeURIComponent(id)}`, {
            query: { format: "metadata", metadataHeaders: ["From", "To", "Subject", "Date"] },
          })
          .then((message) => summarise(message, client.account.email, safeTimezone(tz)))
          .catch(() => undefined),
      );
      return c.json(found.filter((m): m is EmailSummary => Boolean(m)));
    } catch (error) {
      return c.json({ error: googleErrorMessage(error) }, 502);
    }
  });
};
