import type { TripRecord, TripsState } from "@alfred/shared";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { dayWords } from "../bills/store";
import type { Db } from "../db/client";
import { allMailClients } from "../icloud/client";
import { newId } from "../lib/ids";
import { deleteSetting, getSetting, SETTING, setSetting } from "../settings/store";
import { buildState, startBuild } from "./build";
import { clockIn } from "./calendar";
import { checkTrips, type TripSettings } from "./check";
import { DOCUMENT_TITLES, keepDocument } from "./documents";
import { hasFlightKey, removeFlightKey, saveFlightKey } from "./flights";
import { answerQuestion, looseQuestions } from "./questions";
import {
  addBooking,
  changeBooking,
  dayOf,
  deleteFiles,
  getTrip,
  listTrips,
  removeBooking,
  removeTrip,
  saveTrip,
  shift,
  updatePage,
} from "./store";
import { tripToday } from "./today";
import { saveMapsKey } from "./traffic";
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
  .refine(({ kind, start, end }) => {
    if (!end) return true;
    const [from, to] = [dayOf(start), dayOf(end)];
    // Over the date line, a plane lands the day before by the clock there.
    if (kind === "flight") return to >= shift(from, -1);
    // With the time left out on either side, only the days can be compared.
    const hasTimes = start.includes("T") && end.includes("T");
    return from === to && hasTimes ? end >= start : to >= from;
  }, "It ends before it starts.");
/** A date typed wrong would make the trip months long. */
const FARTHEST_DAYS = 7;

/** Why a booking's dates look wrong for this trip, if they do. */
function tooFar(trip: TripRecord, { start, end = start }: { start: string; end?: string }) {
  const [first, last] = [dayOf(start), dayOf(end)].sort();
  if (
    first! >= shift(trip.startsOn, -FARTHEST_DAYS) &&
    last! <= shift(trip.endsOn, FARTHEST_DAYS)
  ) {
    return undefined;
  }
  const day = first! < shift(trip.startsOn, -FARTHEST_DAYS) ? first! : last!;
  return `${dayWords(day)} is far outside the trip. Check the date, or change the trip's own dates first.`;
}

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
    if (enabled && (await allMailClients()).length === 0) {
      return c.json(
        { error: "Connect a Google account or iCloud Mail first, so Alfred can read your mail." },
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
    const { error } = await answerQuestion(s.db, s.config.dataDir, c.req.param("question"), answer);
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
    const outside = before.bookings.filter(
      ({ start, end = start }) => dayOf(start) < trip.startsOn || dayOf(end) > trip.endsOn,
    );
    if (outside.length) {
      const names = outside.map((booking) => booking.title).join(" and ");
      return c.json(
        { error: `${names} would be outside those days. Change or remove that first.` },
        400,
      );
    }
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
    const trip = await getTrip(s.db, id);
    if (!trip) return c.json({ error: "No such trip" }, 404);
    const problem = tooFar(trip, parsed.data);
    if (problem) return c.json({ error: problem }, 400);
    await addBooking(s.db, id, parsed.data);
    return c.json(await answer(id), 201);
  });

  // The owner's own change of a booking. A box that was emptied is taken out.
  app.put("/api/trips/:id/bookings/:booking", async (c) => {
    const parsed = bookingSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const trip = await getTrip(s.db, c.req.param("id"));
    const booking = trip?.bookings.find(({ id }) => id === c.req.param("booking"));
    if (!trip || !booking) {
      return c.json({ error: "That's no longer on the trip. It was taken off in between." }, 404);
    }
    const problem = tooFar(trip, parsed.data);
    if (problem) return c.json({ error: problem }, 400);
    const empty = { end: null, from: null, to: null, place: null, confirmation: null };
    const given = Object.entries(parsed.data).filter(([, value]) => value !== undefined);
    await changeBooking(s.db, booking.id, {
      ...empty,
      details: null,
      ...Object.fromEntries(given),
      // The city came with the old address.
      ...(parsed.data.place !== booking.place && { city: null }),
    });
    return c.json(await answer(c.req.param("id")));
  });

  // Puts one detail right, such as the airport of a city with two, or the airline's new time.
  app.patch("/api/trips/:id/bookings/:booking", async (c) => {
    const parsed = z
      .object({
        start: timeField.optional(),
        from: optionalText,
        to: optionalText,
        leadMinutes: z.number().int().min(0).max(600).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    await changeBooking(s.db, c.req.param("booking"), parsed.data);
    return c.json(await answer(c.req.param("id")));
  });

  // What the day needs right now: the flight, the way there, the airport.
  app.get("/api/trips/:id/today", async (c) => {
    const trip = await getTrip(s.db, c.req.param("id"));
    if (!trip) return c.json({ error: "No such trip" }, 404);
    const zone = safeTimezone(c.req.query("zone"));
    const day = c.req.query("day") ?? clockIn(Date.now(), zone).slice(0, 10);
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) return c.json({ error: "Pick a day." }, 400);
    return c.json(await tripToday(s.db, trip, day, zone));
  });

  // A boarding pass, a receipt or anything else to have at hand for a booking.
  app.post(
    "/api/trips/:id/bookings/:booking/documents",
    bodyLimit({
      maxSize: s.config.uploadMaxBytes,
      onError: (c) => c.json({ error: "That file is too large." }, 413),
    }),
    async (c) => {
      const form = await c.req.parseBody().catch(() => null);
      const file = form?.file;
      if (!(file instanceof File) || !file.size) return c.json({ error: "Pick a file." }, 400);
      const kind = form?.kind === "pass" || form?.kind === "bag" ? form.kind : "other";
      const title =
        String(form?.title ?? "")
          .trim()
          .slice(0, 80) ||
        DOCUMENT_TITLES[kind] ||
        file.name;
      const { error } = await keepDocument(
        s.db,
        s.config.dataDir,
        c.req.param("booking"),
        { name: file.name, mime: file.type, data: Buffer.from(await file.arrayBuffer()) },
        { kind, title },
      );
      return error ? c.json({ error }, 400) : c.json(await answer(c.req.param("id")), 201);
    },
  );

  app.delete("/api/trips/:id/bookings/:booking/documents/:document", async (c) => {
    const { id, booking: bookingId, document } = c.req.param();
    const booking = (await getTrip(s.db, id))?.bookings.find((b) => b.id === bookingId);
    const gone = booking?.documents?.find((d) => d.id === document);
    if (!booking || !gone) return c.json({ error: "No such document" }, 404);
    const documents = booking.documents!.filter((d) => d !== gone);
    await changeBooking(s.db, bookingId, { documents });
    await deleteFiles(s.db, s.config.dataDir, [gone]);
    return c.json(await answer(id));
  });

  // The FlightAware key, for live flight status. It's never sent back.
  app.get("/api/flight-status", async (c) => c.json({ connected: await hasFlightKey(s.db) }));

  app.put("/api/flight-status", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
    const key = String(body?.key ?? "").trim();
    if (!key) return c.json({ error: "Paste your FlightAware key." }, 400);
    const error = await saveFlightKey(s.db, key);
    return error ? c.json({ error }, 400) : c.json({ connected: true });
  });

  app.delete("/api/flight-status", async (c) => {
    await removeFlightKey(s.db);
    return c.json({ connected: false });
  });

  // The Google Maps key, for the drive with traffic.
  app.get("/api/travel-time", async (c) =>
    c.json({ connected: Boolean(await getSetting(s.db, SETTING.googleMaps)) }),
  );

  app.put("/api/travel-time", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
    const key = String(body?.key ?? "").trim();
    if (!key) return c.json({ error: "Paste your Google Maps key." }, 400);
    const error = await saveMapsKey(s.db, key);
    return error ? c.json({ error }, 400) : c.json({ connected: true });
  });

  app.delete("/api/travel-time", async (c) => {
    await deleteSetting(s.db, SETTING.googleMaps);
    return c.json({ connected: false });
  });

  app.delete("/api/trips/:id/bookings/:booking", async (c) => {
    await removeBooking(s.db, s.config.dataDir, c.req.param("booking"));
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
