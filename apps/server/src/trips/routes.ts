import type { TripsState } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import type { Db } from "../db/client";
import { listAccounts } from "../google/accounts";
import { newId } from "../lib/ids";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { buildState, startBuild } from "./build";
import { checkTrips, type TripSettings } from "./check";
import { answerQuestion, looseQuestions } from "./questions";
import {
  addBooking,
  getTrip,
  listTrips,
  removeBooking,
  removeTrip,
  saveTrip,
  updatePage,
} from "./store";
import { refreshWeather } from "./weather";

const dayField = z.string().regex(/^\d{4}-\d\d-\d\d$/, "Pick the first and last day.");
const tripSchema = z
  .object({
    title: z.string().trim().max(80).optional(),
    destination: z.string().trim().min(2, "Say where you're going.").max(100),
    startsOn: dayField,
    endsOn: dayField,
  })
  .refine((trip) => trip.endsOn >= trip.startsOn, "The last day is before the first.");

const timeField = z.string().regex(/^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/, "Pick a day.");
const optionalText = z
  .string()
  .trim()
  .max(400)
  .optional()
  .transform((value) => value || undefined);
const bookingSchema = z
  .object({
    kind: z.enum(["flight", "train", "bus", "boat", "car", "stay", "food", "activity"]),
    title: z.string().trim().min(1, "Give it a name.").max(120),
    start: timeField,
    end: timeField.optional(),
    from: optionalText,
    to: optionalText,
    place: optionalText,
    confirmation: optionalText,
    details: optionalText,
  })
  .refine((booking) => !booking.end || booking.end >= booking.start, "It ends before it starts.");

async function state(db: Db): Promise<TripsState> {
  const settings = await getSetting<TripSettings>(db, SETTING.trips);
  return {
    enabled: settings?.enabled ?? false,
    checkedAt: settings?.checkedAt ?? null,
    error: settings?.error ?? null,
    trips: (await listTrips(db)).map((trip) => ({ ...trip, ...buildState(trip.id) })),
    questions: await looseQuestions(db),
  };
}

export const tripRoutes: ProtectedRoutes = (app, s) => {
  const answer = async (id: string) => {
    const trip = await getTrip(s.db, id);
    return trip && { ...trip, ...buildState(id) };
  };

  app.get("/api/trips", async (c) => c.json(await state(s.db)));

  app.put("/api/trips/settings", async (c) => {
    const parsed = z
      .object({ enabled: z.boolean(), timezone: z.string().max(80) })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid settings" }, 400);
    const { enabled, timezone } = parsed.data;
    if (enabled && (await listAccounts(s.db)).length === 0) {
      return c.json(
        { error: "Connect a Google account first, so Alfred can read your mail." },
        400,
      );
    }
    const before = await getSetting<TripSettings>(s.db, SETTING.trips);
    const settings: TripSettings = {
      enabled,
      timezone: safeTimezone(timezone),
      checkedAt: before?.checkedAt ?? null,
      error: null,
    };
    await setSetting(s.db, SETTING.trips, settings);
    // The first look reads months of emails, so it carries on after this answers.
    if (enabled) void checkTrips(s.db);
    return c.json(await state(s.db));
  });

  app.post("/api/trips/check", async (c) => {
    await checkTrips(s.db);
    return c.json(await state(s.db));
  });

  app.post("/api/trips", async (c) => {
    const parsed = tripSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const { title, ...trip } = parsed.data;
    const name = title || trip.destination.split(",")[0]!.trim();
    const saved = await saveTrip(s.db, { ...trip, title: name });
    void checkTrips(s.db);
    return c.json(saved, 201);
  });

  app.post("/api/trips/questions/:question", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { answer?: unknown } | null;
    const answer = String(body?.answer ?? "");
    const { error } = await answerQuestion(s.db, c.req.param("question"), answer);
    return error ? c.json({ error }, 400) : c.json(await state(s.db));
  });

  app.get("/api/trips/:id", async (c) => {
    const trip = await answer(c.req.param("id"));
    return trip ? c.json(trip) : c.json({ error: "No such trip" }, 404);
  });

  app.patch("/api/trips/:id", async (c) => {
    const parsed = tripSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const before = await getTrip(s.db, c.req.param("id"));
    if (!before) return c.json({ error: "No such trip" }, 404);
    const { title, ...trip } = parsed.data;
    // Once the owner has set it, it's theirs, and no longer joins another trip by itself.
    const saved = await saveTrip(s.db, { ...trip, id: before.id, title: title || before.title });
    if (saved.page.weather) await refreshWeather(s.db, saved);
    return c.json(await answer(before.id));
  });

  app.delete("/api/trips/:id", async (c) => {
    const removed = await removeTrip(s.db, s.config.dataDir, c.req.param("id"));
    return removed ? c.body(null, 204) : c.json({ error: "No such trip" }, 404);
  });

  // Builds the page, or builds it again. It takes minutes; the trip says how far it is.
  app.post("/api/trips/:id/build", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { wishes?: unknown };
    if (!(await getTrip(s.db, id))) return c.json({ error: "No such trip" }, 404);
    const wishes = typeof body.wishes === "string" ? body.wishes.slice(0, 1000) : undefined;
    await startBuild(s.db, id, wishes);
    return c.json(await answer(id));
  });

  app.post("/api/trips/:id/bookings", async (c) => {
    const id = c.req.param("id");
    const parsed = bookingSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    if (!(await getTrip(s.db, id))) return c.json({ error: "No such trip" }, 404);
    await addBooking(s.db, id, parsed.data);
    return c.json(await answer(id), 201);
  });

  app.delete("/api/trips/:id/bookings/:booking", async (c) => {
    await removeBooking(s.db, c.req.param("booking"));
    return c.json(await answer(c.req.param("id")));
  });

  // Ticks something on a checklist, or adds a line of the owner's own to it.
  app.post("/api/trips/:id/sections/:section/items", async (c) => {
    const { id, section } = c.req.param();
    const parsed = z
      .object({
        item: z.string().optional(),
        done: z.boolean().optional(),
        title: z.string().trim().min(1).max(120).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Write what to add." }, 400);
    const { item, done, title } = parsed.data;
    await updatePage(s.db, id, (page) => ({
      ...page,
      sections: page.sections.map((part) =>
        part.id !== section
          ? part
          : {
              ...part,
              items: title
                ? [...(part.items ?? []), { id: newId("item", 8), title, own: true }]
                : part.items?.map((line) => (line.id === item ? { ...line, done } : line)),
            },
      ),
    }));
    return c.json(await answer(id));
  });

  app.delete("/api/trips/:id/sections/:section", async (c) => {
    const { id, section } = c.req.param();
    await updatePage(s.db, id, (page) => ({
      ...page,
      sections: page.sections.filter((part) => part.id !== section),
    }));
    return c.json(await answer(id));
  });
};
