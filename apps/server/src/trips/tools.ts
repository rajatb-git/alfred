import type { TripBooking, TripRecord, TripResult, TripsListResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { newId } from "../lib/ids";
import { isoDate, localParts } from "../lib/zoned-time";
import { services } from "../services";
import { getSetting, SETTING } from "../settings/store";
import { getUpload, readUploadBytes } from "../uploads/store";
import { buildState, startBuild } from "./build";
import { clockIn } from "./calendar";
import { checkTrips, type TripSettings } from "./check";
import { DOCUMENT_TITLES, keepDocument } from "./documents";
import { answerQuestion, looseQuestions } from "./questions";
import {
  addBooking,
  findTrip,
  listTrips,
  removeBooking,
  removeTrip,
  type SavedTrip,
  saveTrip,
  shift,
  updatePage,
} from "./store";
import { tripToday } from "./today";
import { refreshWeather } from "./weather";
import { inWords } from "./words";

const WAIT_MS = 45_000;

const tripField = z.string().describe("The trip's id from trips_list, or its destination");
const dayField = z.string().regex(/^\d{4}-\d\d-\d\d$/, "Use a date like 2027-06-02");
const timeField = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/, "Use 2027-06-02T14:05, or 2027-06-02 with no time");

const brief = ({ id, title, destination, startsOn, endsOn }: TripRecord) => ({
  id,
  title,
  destination,
  startsOn,
  endsOn,
});

/** A trip's bookings, each with what isn't certain about it first, as small models skip a list. */
const withDoubts = ({
  bookings,
  questions,
}: Pick<SavedTrip, "bookings" | "questions">): TripBooking[] =>
  bookings.map((booking) => {
    const doubt = questions.find(({ bookingId }) => bookingId === booking.id);
    return doubt ? { notCertain: doubt.text, ...booking } : booking;
  });

/** The trip meant, or an error that lists the ones there are. */
async function tripFor(asked: string) {
  const trips = await listTrips(services().db);
  const trip = findTrip(trips, asked);
  const names = trips.map((t) => `${t.title} (${t.startsOn})`).join("; ") || "none yet";
  return trip ? { trip } : { error: `There's no trip like "${asked}". There are: ${names}.` };
}

export const tripsListTool = createTool({
  id: TOOL.tripsList,
  description:
    "List the owner's trips that are on or coming up, with every booking: flights, trains, hotels, addresses, times and confirmation numbers, and what Alfred isn't sure of and has to ask.",
  inputSchema: z.object({
    past: z.boolean().optional().describe("Also list trips that are over"),
    check: z
      .boolean()
      .optional()
      .describe("Look through their email and calendar again first, when they ask you to check"),
  }),
  execute: async ({ past, check }, { requestContext }): Promise<TripsListResult> => {
    const { db } = services();
    const today = isoDate(localParts(Date.now(), readContext(requestContext).timezone));
    let note: string | undefined;
    if (check) {
      // The first look can take minutes, so this answers with what's there by then.
      const waited = new Promise<"waited">((resolve) => setTimeout(resolve, WAIT_MS, "waited"));
      const settings = await getSetting<TripSettings>(db, SETTING.trips);
      if (!settings?.enabled) {
        note =
          "Reading their email and calendar for trips is off. They can turn it on under Trips.";
      } else if ((await Promise.race([checkTrips(db), waited])) === "waited") {
        note = "Alfred is still reading their email and calendar, so something may be missing.";
      } else {
        const { error } = (await getSetting<TripSettings>(db, SETTING.trips)) ?? settings;
        if (error) note = `Not everything could be checked: ${error}`;
      }
    }
    const trips = (await listTrips(db)).filter((trip) => past || trip.endsOn >= today);
    const loose = await looseQuestions(db);
    const open = [...trips.flatMap((trip) => trip.questions), ...loose];
    return {
      today,
      // First as well, for the same reason.
      ...(open.length
        ? {
            notCertain: `Say this isn't certain and ask them, when it bears on what they asked: ${open.map(({ text }) => text).join(" ")}`,
          }
        : {}),
      ...(note ? { note } : {}),
      trips: trips.map(({ page, fromEmail: _, ...trip }) => ({
        ...trip,
        bookings: withDoubts(trip),
        hasPage: Boolean(page.builtAt),
      })),
      ...(loose.length ? { questions: loose } : {}),
    };
  },
});

export const tripsGetTool = createTool({
  id: TOOL.tripsGet,
  description:
    "Read a trip's whole page: its plan for each day, places, packing list, notes and weather.",
  inputSchema: z.object({ trip: tripField }),
  execute: async (input): Promise<{ trip?: TripRecord; error?: string }> => {
    const { trip, error } = await tripFor(input.trip);
    if (!trip) return { error };
    return { trip: { ...trip, bookings: withDoubts(trip), ...buildState(trip.id) } };
  },
});

export const tripsSaveTool = createTool({
  id: TOOL.tripsSave,
  description: "Add a trip, or change a trip's name, destination or dates.",
  inputSchema: z.object({
    trip: tripField.optional().describe("Only to change one: its id or destination"),
    destination: z.string().min(2).max(100).optional().describe("Such as Lisbon, Portugal"),
    startsOn: dayField.optional(),
    endsOn: dayField.optional(),
    title: z.string().min(2).max(80).optional().describe("A name for it; the destination if not"),
  }),
  execute: async (input): Promise<TripResult> => {
    const { db } = services();
    let before: TripRecord | undefined;
    if (input.trip) {
      const { trip, error } = await tripFor(input.trip);
      if (!trip) return { error };
      before = trip;
    }
    const destination = input.destination ?? before?.destination;
    const startsOn = input.startsOn ?? before?.startsOn;
    const endsOn = input.endsOn ?? before?.endsOn;
    if (!destination || !startsOn || !endsOn) {
      return { error: "A trip needs a destination and its first and last day." };
    }
    if (endsOn < startsOn) return { error: "The last day is before the first." };
    const title = input.title ?? before?.title ?? destination.split(",")[0]!;
    const trip = await saveTrip(db, { id: before?.id, title, destination, startsOn, endsOn });
    if (trip.page.weather) await refreshWeather(db, trip);
    // What their mail and calendar know about it, when reading those is on.
    void checkTrips(db);
    return { trip: brief(trip), ...(before ? {} : { note: "Its page isn't built yet." }) };
  },
});

export const tripsBookTool = createTool({
  id: TOOL.tripsBook,
  description:
    "Write down something the owner has booked or planned for a trip: a flight, train, hotel, car, table or activity. This only keeps it; it books nothing.",
  inputSchema: z.object({
    trip: tripField,
    kind: z.enum(["flight", "train", "bus", "boat", "car", "stay", "food", "activity"]),
    title: z.string().min(2).max(120).describe("Such as TP 202, or Hotel Avenida"),
    start: timeField.describe("When it starts or leaves, or check-in, on the clock there"),
    end: timeField.optional(),
    from: z.string().max(80).optional(),
    to: z.string().max(80).optional(),
    place: z.string().max(200).optional().describe("Its address or name, for a map"),
    confirmation: z.string().max(60).optional(),
    details: z.string().max(400).optional(),
  }),
  execute: async ({ trip: asked, ...booking }): Promise<TripResult> => {
    const { db } = services();
    const { trip, error } = await tripFor(asked);
    if (!trip) return { error };
    if (booking.end && booking.end < booking.start) return { error: "It ends before it starts." };
    const id = await addBooking(db, trip.id, booking);
    return { trip: brief(trip), booking: { id, ...booking } satisfies TripBooking };
  },
});

export const tripsBuildTool = createTool({
  id: TOOL.tripsBuild,
  description:
    "Build a trip's page: a photo, the weather, places to see and eat from the web, a plan for each day around the bookings, a packing list and good things to know. Also builds it again after changes. It takes a few minutes and carries on by itself.",
  inputSchema: z.object({
    trip: tripField,
    wishes: z
      .string()
      .max(1000)
      .optional()
      .describe("What the owner wants from the trip, such as: with a toddler, no museums"),
  }),
  execute: async ({ trip: asked, wishes }): Promise<TripResult> => {
    const { trip, error } = await tripFor(asked);
    if (!trip) return { error };
    await startBuild(services().db, trip.id, wishes);
    return { trip: brief(trip), note: "The page is being built. It takes a few minutes." };
  },
});

export const tripsSectionTool = createTool({
  id: TOOL.tripsSection,
  description:
    "Write a section of a trip's page yourself: useful phrases, a day trip, a checklist, places, anything they ask for. A section with the same title is replaced. Look things up first when it needs facts.",
  inputSchema: z.object({
    trip: tripField,
    title: z.string().min(2).max(80),
    kind: z
      .enum(["text", "places", "facts", "checklist", "plan"])
      .describe(
        "text is Markdown; places are cards with a map link; facts are short notes; a checklist can be ticked; plan puts its items under their days",
      ),
    text: z.string().max(6000).optional().describe("For text"),
    items: z
      .array(
        z.object({
          title: z.string().min(1).max(120),
          text: z.string().max(700).optional(),
          url: z.string().max(500).optional(),
          day: dayField.optional().describe("For a plan"),
        }),
      )
      .max(60)
      .optional()
      .describe("For the other kinds"),
  }),
  execute: async ({ trip: asked, title, kind, text, items }): Promise<TripResult> => {
    const { trip, error } = await tripFor(asked);
    if (!trip) return { error };
    if (kind === "text" ? !text?.trim() : !items?.length) {
      return { error: kind === "text" ? "Pass text." : "Pass items." };
    }
    if (kind === "plan" && items?.some((item) => !item.day)) {
      return { error: "Each item of a plan needs its day." };
    }
    await updatePage(services().db, trip.id, (page) => {
      const before = page.sections.find((s) => s.title.toLowerCase() === title.toLowerCase());
      const section = {
        id: before?.id ?? newId("sec", 8),
        title,
        kind,
        ...(kind === "text"
          ? { text }
          : {
              items: items!.map(({ url, ...item }) => ({
                id: newId("item", 8),
                ...item,
                ...(url && /^https?:\/\//.test(url) ? { url } : {}),
              })),
            }),
      };
      return {
        ...page,
        sections: before
          ? page.sections.map((s) => (s.id === before.id ? section : s))
          : [...page.sections, section],
      };
    });
    return { trip: brief(trip), note: `“${title}” is on the page.` };
  },
});

export const tripsRemoveTool = createTool({
  id: TOOL.tripsRemove,
  description:
    "Take a booking or a section off a trip, or remove the whole trip with its page, which the owner approves first. It cancels nothing with the airline or hotel.",
  inputSchema: z.object({
    trip: tripField,
    booking: z.string().optional().describe("A booking's id, to remove only that"),
    section: z.string().optional().describe("A section's title, to remove only that"),
  }),
  requireApproval: ({ booking, section }) => !booking && !section,
  execute: async ({ trip: asked, booking, section }): Promise<TripResult> => {
    const { db, config } = services();
    const { trip, error } = await tripFor(asked);
    if (!trip) return { error };
    if (booking) {
      return trip.bookings.some((b) => b.id === booking) &&
        (await removeBooking(db, config.dataDir, booking))
        ? { trip: brief(trip), note: "The booking is off the trip." }
        : { error: "That trip has no such booking." };
    }
    if (section) {
      const same = (title: string) => title.toLowerCase() === section.toLowerCase();
      if (!trip.page.sections.some((s) => same(s.title))) {
        return { error: "That page has no such section." };
      }
      await updatePage(db, trip.id, (page) => ({
        ...page,
        sections: page.sections.filter((s) => !same(s.title)),
      }));
      return { trip: brief(trip), note: "The section is off the page." };
    }
    await removeTrip(db, config.dataDir, trip.id);
    return { note: `${trip.title} is removed.` };
  },
});

export const tripsAnswerTool = createTool({
  id: TOOL.tripsAnswer,
  description:
    "Settle a question about a trip, from the questions in trips_list, with what the owner said. Only call it once they've answered; never answer for them.",
  inputSchema: z.object({
    question: z.string().describe("The question's id"),
    answer: z
      .string()
      .describe(
        "One of its options, word for word. With input time, a time such as 18:10; with input date, a day such as 2027-06-09",
      ),
  }),
  execute: async ({ question, answer }): Promise<TripResult> => {
    const { db, config } = services();
    const { tripId, error } = await answerQuestion(db, config.dataDir, question, answer);
    if (error) return { error };
    const trip = (await listTrips(db)).find((item) => item.id === tripId);
    return { ...(trip ? { trip: brief(trip) } : {}), note: "Settled." };
  },
});

export const tripsTodayTool = createTool({
  id: TOOL.tripsToday,
  description:
    "What a day of a trip needs right now: flight status, delay, gate and bag belt, where the plane is, the drive there with today's traffic, when to leave, airport delays and security lines.",
  inputSchema: z.object({
    trip: tripField.optional().describe("Leave out for the trip that's on now, or the next one"),
    day: z.string().optional().describe("today, tomorrow or a date such as 2027-06-02"),
  }),
  execute: async (
    { trip: asked, day },
    { requestContext },
  ): Promise<{
    trip?: TripResult["trip"];
    day?: string;
    now?: string;
    today?: string[];
    error?: string;
  }> => {
    const { db } = services();
    const zone = readContext(requestContext).timezone;
    const now = clockIn(Date.now(), zone);
    const { trip, error } = asked
      ? await tripFor(asked)
      : { trip: (await listTrips(db)).find((t) => t.endsOn >= now.slice(0, 10)), error: undefined };
    if (!trip) return { error: error ?? "There are no trips coming up." };
    // Before a trip starts, its first day is what they mean.
    const soonest = [now.slice(0, 10), trip.startsOn].sort()[1]!;
    let about = /\d{4}-\d\d-\d\d/.exec(day ?? "")?.[0] ?? soonest;
    if (day === "tomorrow") about = shift(now.slice(0, 10), 1);
    const today = await tripToday(db, trip, about, zone);
    return { trip: brief(trip), day: about, now, today: inWords(today, trip, zone) };
  },
});

export const tripsKeepTool = createTool({
  id: TOOL.tripsKeep,
  description:
    "Keep a file they attached in this chat, such as a boarding pass or a bag receipt, with its booking, so it's at hand on the trip's page for the day. It doesn't check in or buy a bag.",
  inputSchema: z.object({
    trip: tripField,
    booking: z.string().describe("The booking's id, from trips_list"),
    uploadId: z.string().describe('The file in this chat, such as "upl_..."'),
    kind: z.enum(["pass", "bag", "other"]).describe("pass is a boarding pass, bag a bag receipt"),
    title: z.string().max(80).optional().describe("Such as Boarding pass, Jo"),
  }),
  execute: async ({ trip: asked, booking, uploadId, kind, title }): Promise<TripResult> => {
    const { db, config } = services();
    const { trip, error } = await tripFor(asked);
    if (!trip) return { error };
    const upload = await getUpload(db, uploadId);
    if (!upload) return { error: "There's no such file in this chat. Ask them to attach it." };
    const file = {
      name: upload.name,
      mime: upload.mime,
      data: await readUploadBytes(config.dataDir, uploadId),
    };
    const name = title || DOCUMENT_TITLES[kind] || upload.name;
    const kept = await keepDocument(db, config.dataDir, booking, file, { kind, title: name });
    if (kept.error) return { error: kept.error };
    return { trip: brief(trip), note: `“${name}” is on the page for the day.` };
  },
});

registerToolset({
  id: "trips",
  summary:
    "the owner's trips and travel: flights and whether they're on time, when to leave for the airport, its security lines, boarding passes, trains, their hotel and its address, times, confirmation numbers, plans for each day, packing, and building or changing a trip's own page",
  describe: async () => {
    const trips = await listTrips(services().db);
    const names = trips.map((t) => `${t.title} (${t.startsOn} to ${t.endsOn})`).join("; ");
    return `trips_*: the owner's trips. There are: ${names || "none yet"}.
You can't check them in, add or buy a bag, change a seat, book, pay for or cancel anything. When asked to, start by saying that you can't, then that the trip's On the day page has the airline's links and their confirmation number.
For a question about a booking, call trips_list and answer from it. Times are on the clock where it happens.
Alfred compares each trip with their email and calendar. When trips_list has questions about what they asked, say what isn't certain and ask them, then call trips_answer with what they say. Never settle one yourself, and never guess a date, time, place or number that you don't have: ask.
Each trip has a page of its own. After adding a trip, or when they ask for a page or a plan, call trips_build with what they want from the trip; it researches and writes the page by itself. To add or change one thing on the page, use trips_section. trips_book writes down something they've booked. For the day itself (is it on time, which gate, when to leave, traffic, airport security lines) call trips_today with no trip: it finds the one that's on, so don't ask which. Say its times as they are, and say when something is an estimate or isn't known.`;
  },
  tools: () => ({
    [TOOL.tripsList]: tripsListTool,
    [TOOL.tripsGet]: tripsGetTool,
    [TOOL.tripsSave]: tripsSaveTool,
    [TOOL.tripsBook]: tripsBookTool,
    [TOOL.tripsBuild]: tripsBuildTool,
    [TOOL.tripsSection]: tripsSectionTool,
    [TOOL.tripsRemove]: tripsRemoveTool,
    [TOOL.tripsAnswer]: tripsAnswerTool,
    [TOOL.tripsToday]: tripsTodayTool,
    [TOOL.tripsKeep]: tripsKeepTool,
  }),
});
