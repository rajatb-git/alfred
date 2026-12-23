import type { TripItem, TripRecord, TripSection } from "@alfred/shared";
import { generateText } from "ai";
import { z } from "zod";
import type { Db } from "../db/client";
import { newId } from "../lib/ids";
import { mapLimit } from "../lib/map-limit";
import { addDays, isoDate, localDay, parseIsoDate } from "../lib/zoned-time";
import { createChatModel, resolveDefaultModelId } from "../models/registry";
import { services } from "../services";
import { prepareImage } from "../uploads/image";
import { deleteUpload, saveUpload } from "../uploads/store";
import { selectExcerpt } from "../web/deep-research";
import { safeFetch } from "../web/http";
import { webOverride } from "../web/override";
import { readPage } from "../web/read-page";
import { webSearch } from "../web/search";
import { getTrip, updatePage } from "./store";
import { refreshWeather } from "./weather";

const PAGES_READ = 4;
const EXCERPT_CHARS = 2200;
const PLAN_DAYS = 21;

type Part = Pick<TripSection, "title" | "kind"> & {
  /** What to look up on the web first. */
  search?: (destination: string) => string;
  ask: string;
};

/** The parts of a page, in the order they're made. Each is one small question to the model. */
const PARTS: Part[] = [
  {
    title: "See and do",
    kind: "places",
    search: (destination) => `best things to do in ${destination}`,
    ask: "Pick 6 to 8 sights and things to do that suit this trip. title is the place's name as a map would know it. text is one or two sentences: what it is and why it's worth it.",
  },
  {
    title: "Eat and drink",
    kind: "places",
    search: (destination) => `where locals eat best restaurants cafes ${destination}`,
    ask: "Pick 5 to 7 places to eat and drink. title is the place's name as a map would know it. text is one or two sentences: what to have there and what it's like.",
  },
  {
    title: "Good to know",
    kind: "facts",
    search: (destination) => `${destination} travel tips airport transport money tipping plugs`,
    ask: "Write 5 to 7 practical notes: getting in from the airport or station, getting around, money and tipping, plugs, and anything visitors get wrong. title is two or three words. text is one or two sentences.",
  },
  {
    title: "Packing list",
    kind: "checklist",
    ask: "List 10 to 16 things to pack for this trip's weather, length and plans, the easily forgotten ones too. title is the thing, in a few words. No text.",
  },
  {
    title: "Ideas for each day",
    kind: "plan",
    ask: "Give one or two ideas for every day of the trip that fit around its bookings, near each other where they can be, easy on the first and last day. Use the places on the page. day is the date. title is a few words. text is one sentence.",
  },
];

const building = new Map<string, string>();
const failed = new Map<string, string>();

/** What Alfred is doing to a trip's page now, and what went wrong the last time. */
export const buildState = (id: string) => ({
  building: building.get(id),
  buildError: failed.get(id),
});

const itemSchema = z.object({
  title: z.string().trim().min(1).max(120),
  text: z.string().trim().max(700).nullish(),
  source: z.coerce.number().int().nullish().catch(undefined),
  day: z.string().nullish(),
});

/** The items in an answer. Each is read by itself, so one written badly doesn't lose the rest. */
function itemsIn(said: string): z.infer<typeof itemSchema>[] {
  return (said.match(/\{[^{}]*\}/g) ?? []).flatMap((text) => {
    try {
      const item = itemSchema.safeParse(JSON.parse(text));
      return item.success ? [item.data] : [];
    } catch {
      return [];
    }
  });
}

const SYSTEM = `You write one part of a page about someone's trip, for the traveller to read.
Answer with one JSON object and nothing else:
{"items": [{"title": "...", "text": "...", "source": 2, "day": "2027-06-02"}]}
- Write plainly and warmly, to "you". No headings, Markdown or emoji.
- With notes from the web, use what they say, and give the number of the note as source. Leave source out when it's not from a note.
- Only real places and facts you're sure of. Never make up opening hours, prices or addresses.
- Only give day when you're asked for it.`;

async function ask(prompt: string, system = SYSTEM): Promise<string> {
  const modelId = await resolveDefaultModelId();
  if (!modelId) throw new Error("There's no model to write the page with. Check Ollama.");
  const { text } = await generateText({
    model: createChatModel(modelId),
    system,
    prompt,
    maxOutputTokens: 3000,
    providerOptions: { ollama: { think: false } },
    abortSignal: AbortSignal.timeout(5 * 60_000),
  });
  return text;
}

/** What the model needs to know about a trip, in a few lines. */
function factsOf(trip: TripRecord): string {
  const day = (iso: string) => localDay(parseIsoDate(iso.slice(0, 10))!);
  const { weather, wishes } = trip.page;
  const lows = weather?.days.map((d) => d.low) ?? [];
  const highs = weather?.days.map((d) => d.high) ?? [];
  return [
    `Trip: ${trip.title}, to ${trip.destination}, ${day(trip.startsOn)} to ${day(trip.endsOn)}.`,
    ...(trip.bookings.length
      ? [
          "Bookings:",
          ...trip.bookings.map(
            (b) =>
              `- ${b.start.replace("T", " ")}${b.end ? ` to ${b.end.replace("T", " ")}` : ""}: ${b.kind}, ${b.title}${b.from && b.to ? `, ${b.from} to ${b.to}` : ""}${b.place ? `, ${b.place}` : ""}`,
          ),
        ]
      : ["Nothing is booked yet."]),
    ...(weather
      ? [
          `Weather${weather.usual ? " (as it was last year)" : ""}: ${Math.min(...lows)} to ${Math.max(...highs)} °C.`,
        ]
      : []),
    ...(wishes ? [`What the traveller asked for: ${wishes}`] : []),
  ].join("\n");
}

/** Searches the web and reads the best few pages, as numbered notes. */
async function research(query: string): Promise<{ url: string; text: string }[]> {
  const web = webOverride();
  try {
    const results = await (web.search ?? webSearch)(services().config, query, { count: 8 });
    const notes = await mapLimit(results.slice(0, PAGES_READ), 2, async (result) => {
      try {
        const page = await (web.read ?? readPage)(result.url, { maxChars: 40_000 });
        return { url: page.url, text: selectExcerpt(page.content, query, EXCERPT_CHARS) };
      } catch {
        return { url: result.url, text: `${result.title}. ${result.snippet}` };
      }
    });
    return notes.filter((note) => note.text.length > 40);
  } catch {
    // With no search, the model still knows most places.
    return [];
  }
}

/** The destination's photo from Wikipedia, kept with the uploads. */
async function addPhoto(db: Db, trip: TripRecord): Promise<void> {
  const before = trip.page.photo;
  if (before?.of === trip.destination) return;
  const get = webOverride().fetch ?? safeFetch;
  const { config } = services();
  // Wikipedia turns away programs that pass for a browser.
  const headers = { "user-agent": "Alfred/0.1 (self-hosted personal assistant)" };
  try {
    const name = trip.destination.split(",")[0]!.trim().replace(/ /g, "_");
    const summary = await get(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name)}`,
      { headers },
    );
    if (summary.status >= 400) throw new Error(`Wikipedia answered ${summary.status}.`);
    const { thumbnail, originalimage, content_urls } = JSON.parse(
      summary.body.toString("utf8"),
    ) as {
      thumbnail?: { source: string };
      originalimage?: { source: string };
      content_urls?: { desktop?: { page?: string } };
    };
    if (!thumbnail || !content_urls?.desktop?.page) return;
    // Wikipedia makes a few set widths; 1280 fills the top of a page.
    const wide = thumbnail.source.replace(/\/\d+px-/, "/1280px-");
    const options = { headers, maxBytes: 20_000_000, timeoutMs: 30_000 };
    let photo = await get(wide, options);
    if (photo.status >= 400 && originalimage) {
      photo = await get(originalimage.source, options);
    }
    if (photo.status >= 400) return;
    const picture = await prepareImage(photo.body);
    const upload = await saveUpload(db, config.dataDir, {
      name: `${trip.destination}.${picture.mime === "image/png" ? "png" : "jpg"}`,
      mime: picture.mime,
      data: picture.data,
    });
    const credit = content_urls.desktop.page;
    await updatePage(db, trip.id, (page) => ({
      ...page,
      photo: { uploadId: upload.id, credit, of: trip.destination },
    }));
    if (before) await deleteUpload(db, config.dataDir, before.uploadId);
    if (!(await getTrip(db, trip.id))) await deleteUpload(db, config.dataDir, upload.id);
  } catch (error) {
    console.error(`[alfred] no photo for ${trip.title}:`, (error as Error).message);
  }
}

/** Asks for one part of the page, and puts it in the place of the one it had. */
async function buildPart(db: Db, id: string, part: Part): Promise<void> {
  const trip = await getTrip(db, id);
  if (!trip) return;
  const notes = part.search ? await research(part.search(trip.destination)) : [];
  const days = Array.from({ length: PLAN_DAYS }, (_, i) =>
    isoDate(addDays(parseIsoDate(trip.startsOn)!, i)),
  ).filter((day) => day <= trip.endsOn);
  const onPage = trip.page.sections.filter((section) => section.kind === "places");
  const prompt = [
    factsOf(trip),
    ...(part.kind === "plan"
      ? [
          `The days: ${days.join(", ")}.`,
          `Places on the page: ${
            onPage
              .flatMap((s) => s.items ?? [])
              .map((item) => item.title)
              .join("; ") || "none"
          }.`,
        ]
      : []),
    ...notes.map((note, i) => `[note ${i + 1}] ${note.text}`),
    `The part to write is "${part.title}". ${part.ask}`,
  ].join("\n\n");
  const items = itemsIn(await ask(prompt));
  if (!items.length) throw new Error("The model's answer had nothing to use.");
  const kept: TripItem[] = items
    .filter((item) => part.kind !== "plan" || (item.day && days.includes(item.day)))
    .map((item) => ({
      id: newId("item", 8),
      title: item.title,
      text: item.text || undefined,
      // A link only ever comes from a page that was read.
      url: item.source ? notes[item.source - 1]?.url : undefined,
      ...(part.kind === "plan" ? { day: item.day! } : {}),
    }));
  await updatePage(db, id, (page) => {
    const before = page.sections.find((section) => section.built && section.title === part.title);
    // What was ticked, or added by hand, stays.
    const ticked = new Set(before?.items?.filter((i) => i.done).map((i) => i.title.toLowerCase()));
    const section: TripSection = {
      id: before?.id ?? newId("sec", 8),
      title: part.title,
      kind: part.kind,
      built: true,
      items: [
        ...kept.map((item) =>
          ticked.has(item.title.toLowerCase()) ? { ...item, done: true } : item,
        ),
        ...(before?.items?.filter((item) => item.own) ?? []),
      ],
    };
    const sections = before
      ? page.sections.map((other) => (other.id === before.id ? section : other))
      : [...page.sections, section];
    return { ...page, sections };
  });
}

async function build(db: Db, id: string): Promise<void> {
  const step = (words: string) => building.set(id, words);
  const start = await getTrip(db, id);
  if (!start) return;
  await addPhoto(db, start);
  step("Checking the weather");
  await refreshWeather(db, start);

  const missed: string[] = [];
  for (const part of PARTS) {
    step(`Writing “${part.title}”`);
    try {
      await buildPart(db, id, part);
    } catch (error) {
      console.error(`[alfred] couldn't write "${part.title}":`, (error as Error).message);
      missed.push(part.title);
    }
  }
  if (missed.length === PARTS.length) {
    throw new Error("Alfred couldn't write any of the page. Check that Ollama is running.");
  }
  step("Writing the introduction");
  const trip = await getTrip(db, id);
  if (!trip) return;
  const intro = await ask(
    `${factsOf(trip)}\n\nWrite the two sentences that open this trip's page: what this trip will be like, for these dates and plans.`,
    'You open a page about someone\'s trip with two plain, warm sentences to "you". No greeting, Markdown or emoji. Answer with only the sentences.',
  ).catch(() => "");
  await updatePage(db, id, (page) => ({
    ...page,
    intro: intro.trim().slice(0, 600) || page.intro,
    builtAt: new Date().toISOString(),
  }));
  if (missed.length) {
    throw new Error(`Alfred couldn't write ${missed.join(" or ")}. Build the page again to retry.`);
  }
}

/** Builds a trip's page, or builds it again. It carries on after this returns; see buildState. */
export async function startBuild(db: Db, id: string, wishes?: string): Promise<void> {
  if (building.has(id)) return;
  building.set(id, "Finding a photo");
  failed.delete(id);
  if (wishes !== undefined) {
    await updatePage(db, id, (page) => ({ ...page, wishes: wishes.trim() || undefined }));
  }
  void build(db, id)
    .catch((error) => failed.set(id, (error as Error).message))
    .finally(() => building.delete(id));
}
