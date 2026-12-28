import type { CalendarChangeResult, CalendarEventsResult, FreeTimeResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../../agent/context";
import { createFakeGoogle, type FakeGoogle } from "../../testing/fake-google";
import { createHarness, type Harness } from "../../testing/harness";
import { saveAccount } from "../accounts";
import { clearAccessTokens } from "../client";
import { setGoogleFetch } from "../http";
import type { GcalAttendee, GcalCalendar, GcalEvent } from "./format";
import {
  calendarCreateEventTool,
  calendarDeleteEventTool,
  calendarFindFreeTimeTool,
  calendarListCalendarsTool,
  calendarListEventsTool,
  calendarRespondTool,
  calendarUpdateEventTool,
} from "./tools";

const ENV = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
const WORK = "me@work.example";
const HOME = "me@home.example";

const context = (now = "2026-12-21T08:00:00Z") =>
  makeRequestContext({
    threadId: "t1",
    modelId: "fake",
    think: false,
    toolsets: ["calendar"],
    timezone: "Europe/London",
    now: new Date(now),
  });

// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown, now?: string) =>
  tool.execute(input, { requestContext: context(now) }) as Promise<T>;

let google: FakeGoogle;
let h: Harness;

const timed = (
  id: string,
  summary: string,
  start: string,
  end: string,
  extra: Partial<GcalEvent> = {},
): GcalEvent => ({
  id,
  summary,
  start: { dateTime: start, timeZone: "Europe/London" },
  end: { dateTime: end, timeZone: "Europe/London" },
  ...extra,
});

/** Gives an account its calendars, and each calendar its events. */
function calendars(email: string, list: (GcalCalendar & { events?: GcalEvent[] })[]) {
  google.on("GET", /\/calendar\/v3\/users\/me\/calendarList$/, (req) =>
    req.email === email ? { items: list.map(({ events: _, ...c }) => c) } : undefined,
  );
  google.on("GET", /\/calendar\/v3\/calendars\/[^/]+\/events$/, (req) => {
    if (req.email !== email) return undefined;
    const id = decodeURIComponent(req.url.pathname.split("/")[4]!);
    const calendar = list.find((c) => c.id === id);
    if (!calendar) return undefined;
    const from = Date.parse(req.url.searchParams.get("timeMin")!);
    const to = Date.parse(req.url.searchParams.get("timeMax")!);
    const inRange = (calendar.events ?? []).filter((e) => {
      const start = Date.parse(e.start?.dateTime ?? `${e.start?.date}T00:00:00Z`);
      const end = Date.parse(e.end?.dateTime ?? `${e.end?.date}T00:00:00Z`);
      return start < to && end > from;
    });
    return { items: inRange };
  });
}

beforeEach(async () => {
  google = createFakeGoogle();
  setGoogleFetch(google.fetcher);
  clearAccessTokens();
  h = await createHarness({ env: ENV });
  for (const email of [WORK, HOME]) {
    const account = await saveAccount(h.services.db, {
      email,
      scopes: [],
      refreshToken: `refresh-${email}`,
    });
    if (email === WORK) {
      await h.services.db.execute({
        sql: "UPDATE google_accounts SET label = 'Work' WHERE id = ?",
        args: [account.id],
      });
    }
  }
  calendars(WORK, [
    {
      id: WORK,
      primary: true,
      accessRole: "owner",
      selected: true,
      backgroundColor: "#5FB3A1",
      events: [
        timed("w1", "Standup", "2026-12-21T09:00:00Z", "2026-12-21T10:30:00Z", {
          attendees: [
            { email: WORK, self: true, responseStatus: "accepted" },
            { email: "sam@work.example", displayName: "Sam" },
          ],
          hangoutLink: "https://meet.google.com/abc-defg-hij",
        }),
        timed("w2", "Optional talk", "2026-12-21T15:00:00Z", "2026-12-21T16:00:00Z", {
          attendees: [{ email: WORK, self: true, responseStatus: "declined" }],
        }),
        timed("w3", "Lunch with Kim", "2026-12-21T12:00:00Z", "2026-12-21T13:00:00Z"),
      ],
    },
    {
      id: "team@group.calendar.google.com",
      summary: "Team",
      accessRole: "reader",
      selected: true,
      events: [
        timed("t1", "Team offsite planning", "2026-12-21T11:00:00Z", "2026-12-21T12:00:00Z"),
        timed("t2", "Lunch with Kim", "2026-12-21T12:00:00Z", "2026-12-21T13:00:00Z"),
      ],
    },
    {
      id: "old@group.calendar.google.com",
      summary: "Old project",
      accessRole: "owner",
      selected: false,
      events: [timed("o1", "Forgotten", "2026-12-21T14:00:00Z", "2026-12-21T15:00:00Z")],
    },
  ]);
  calendars(HOME, [
    {
      id: HOME,
      primary: true,
      accessRole: "owner",
      events: [
        timed("h1", "Dentist", "2026-12-21T10:00:00Z", "2026-12-21T12:00:00Z", {
          location: "High St",
        }),
        timed("h2", "Reminder: bins", "2026-12-21T13:00:00Z", "2026-12-21T14:00:00Z", {
          transparency: "transparent",
        }),
        {
          id: "h3",
          summary: "Mum visiting",
          start: { date: "2026-12-21" },
          end: { date: "2026-12-23" },
        },
      ],
    },
    {
      id: "en.uk#holiday@group.v.calendar.google.com",
      summary: "Holidays in the UK",
      accessRole: "reader",
      selected: true,
      events: [
        {
          id: "x1",
          summary: "Christmas Day",
          start: { date: "2026-12-25" },
          end: { date: "2026-12-26" },
          transparency: "transparent",
        },
      ],
    },
  ]);
});

afterEach(() => setGoogleFetch(null));

describe("Calendar tools", () => {
  it("lists one day across every account and calendar the owner shows", async () => {
    const result = await run<CalendarEventsResult>(calendarListEventsTool, {
      timeMin: "2026-12-21",
      timeMax: "2026-12-21",
    });
    expect(result.timeMin).toBe("2026-12-21T00:00:00.000Z");
    expect(result.timeMax).toBe("2026-12-22T00:00:00.000Z");
    expect(result.events.map((e) => `${e.start} ${e.title}`)).toEqual([
      "Mon 21 Dec 2026 Mum visiting",
      "Mon 21 Dec 2026, 09:00 Standup",
      "Mon 21 Dec 2026, 10:00 Dentist",
      "Mon 21 Dec 2026, 11:00 Team offsite planning",
      "Mon 21 Dec 2026, 12:00 Lunch with Kim",
      "Mon 21 Dec 2026, 13:00 Reminder: bins",
      "Mon 21 Dec 2026, 15:00 Optional talk",
    ]);
    const [visit, standup] = result.events;
    expect(visit).toMatchObject({ allDay: true, end: "Tue 22 Dec 2026", account: HOME });
    expect(standup).toMatchObject({
      account: WORK,
      myResponse: "accepted",
      meetLink: "https://meet.google.com/abc-defg-hij",
      color: "#5FB3A1",
      attendees: [
        { email: WORK, response: "accepted", self: true },
        { email: "sam@work.example", name: "Sam" },
      ],
    });
  });

  it("reads a range that ends where it starts, or before, as that whole day", async () => {
    for (const timeMax of ["2026-12-21T14:00", "2026-12-21T09:00"]) {
      const result = await run<CalendarEventsResult>(calendarListEventsTool, {
        timeMin: "2026-12-21T14:00",
        timeMax,
      });
      expect(result.timeMin).toBe("2026-12-21T00:00:00.000Z");
      expect(result.timeMax).toBe("2026-12-22T00:00:00.000Z");
      expect(result.events).toHaveLength(7);
    }
  });

  it("lists one account by its label, a week from now by default", async () => {
    const result = await run<CalendarEventsResult>(calendarListEventsTool, { account: "work" });
    expect(result.timeMin).toBe("2026-12-21T08:00:00.000Z");
    expect(result.timeMax).toBe("2026-12-28T08:00:00.000Z");
    expect(new Set(result.events.map((e) => e.account))).toEqual(new Set([WORK]));
    const list = await run<{ calendars: { name: string; primary: boolean }[] }>(
      calendarListCalendarsTool,
      {},
    );
    expect(list.calendars.slice(0, 2).map((c) => c.primary)).toEqual([true, true]);
    expect(list.calendars.map((c) => c.name)).toContain("Holidays in the UK");
  });

  it("finds time free in both accounts, ignoring time that isn't really taken", async () => {
    const result = await run<FreeTimeResult>(calendarFindFreeTimeTool, {
      timeMin: "2026-12-22",
      timeMax: "2026-12-22",
      durationMinutes: 60,
    });
    // Mum's two-day visit is an all-day busy event in the home calendar.
    expect(result.slots).toEqual([]);

    const monday = await run<FreeTimeResult>(calendarFindFreeTimeTool, {
      timeMin: "2026-12-21T09:00",
      timeMax: "2026-12-21T17:00",
      durationMinutes: 60,
      accounts: ["work"],
    });
    // The team calendar and the declined talk don't hold the owner's time.
    expect(monday.accounts).toEqual([WORK]);
    expect(monday.slots.map((s) => `${s.start} to ${s.end}`)).toEqual([
      "Mon 21 Dec 2026, 10:30 to Mon 21 Dec 2026, 12:00",
      "Mon 21 Dec 2026, 13:00 to Mon 21 Dec 2026, 17:00",
    ]);
    expect(monday.slots[1]!.minutes).toBe(240);
  });

  it("never offers time that has already gone", async () => {
    const result = await run<FreeTimeResult>(
      calendarFindFreeTimeTool,
      { timeMin: "2026-12-21", timeMax: "2026-12-21", accounts: ["work"], anyTime: true },
      "2026-12-21T13:20:00Z",
    );
    expect(result.slots[0]!.start).toBe("Mon 21 Dec 2026, 13:30");
  });

  it("creates an event at the owner's local time, with guests and a Meet link", async () => {
    let sent: { query: URLSearchParams; body: Record<string, unknown>; email?: string } | undefined;
    google.on("POST", /\/calendars\/primary\/events$/, (req) => {
      sent = {
        query: req.url.searchParams,
        body: req.json() as Record<string, unknown>,
        email: req.email,
      };
      return { id: "new1", ...(req.json() as object), hangoutLink: "https://meet.google.com/new" };
    });
    const result = await run<CalendarChangeResult>(
      calendarCreateEventTool,
      {
        summary: "Budget review",
        start: "2026-07-01T14:00",
        durationMinutes: 45,
        attendees: ["Sam <sam@work.example>"],
        addMeet: true,
        account: "Work",
      },
      "2026-06-30T08:00:00Z",
    );
    expect(sent?.email).toBe(WORK);
    expect(sent?.query.get("sendUpdates")).toBe("all");
    expect(sent?.query.get("conferenceDataVersion")).toBe("1");
    expect(sent?.body).toMatchObject({
      summary: "Budget review",
      start: { dateTime: "2026-07-01T13:00:00.000Z", timeZone: "Europe/London" },
      end: { dateTime: "2026-07-01T13:45:00.000Z", timeZone: "Europe/London" },
      attendees: [{ email: "sam@work.example", displayName: "Sam" }],
      conferenceData: { createRequest: { conferenceSolutionKey: { type: "hangoutsMeet" } } },
    });
    expect(result.event).toMatchObject({
      title: "Budget review",
      start: "Wed 1 Jul 2026, 14:00",
      meetLink: "https://meet.google.com/new",
    });
  });

  it("makes all-day events from dates, counting the last day the way people do", async () => {
    let body: Record<string, unknown> | undefined;
    google.on("POST", /\/calendars\/primary\/events$/, (req) => {
      body = req.json() as Record<string, unknown>;
      return { id: "trip", ...(body as object) };
    });
    const result = await run<CalendarChangeResult>(calendarCreateEventTool, {
      summary: "Edinburgh",
      start: "2026-12-27",
      end: "2026-12-29",
    });
    expect(body).toMatchObject({ start: { date: "2026-12-27" }, end: { date: "2026-12-30" } });
    expect(result.event).toMatchObject({
      allDay: true,
      start: "Sun 27 Dec 2026",
      end: "Tue 29 Dec 2026",
    });
  });

  it("turns down an untitled event, or one that ends as it starts, before asking the owner", async () => {
    const hook = calendarCreateEventTool.beforeApproval!;
    const ctx = {
      toolCallId: "c1",
      toolName: "calendar_create_event",
      requestContext: { alfred: { timezone: "Europe/London", now: "2026-06-28T10:00:00Z" } },
    };
    const refused = (error: string) => ({ proceed: false, output: { error } });
    expect(await hook({ summary: " ", start: "2026-07-01T14:00" }, ctx)).toEqual(
      refused("Give the event a title."),
    );
    expect(
      await hook({ summary: "Call", start: "2026-07-01T14:00", end: "2026-07-01T14:00" }, ctx),
    ).toEqual(refused("The event has to end after it starts."));
    expect(await hook({ summary: "Call", start: "2026-07-01T14:00" }, ctx)).toBeUndefined();
    // "January 8", in the year that's going by.
    const past = { summary: "Dinner", start: "2026-01-08T19:00" };
    expect(await hook(past, ctx)).toMatchObject({
      output: { error: expect.stringContaining("is in the past, as today is 2026-06-28") },
    });
    expect(await hook({ ...past, inThePast: true }, ctx)).toBeUndefined();
  });

  it("sends back a made-up event before asking the owner about it", async () => {
    google.on("GET", /\/calendars\/primary\/events\/w3$/, () => timed("w3", "Lunch", "", ""));
    const ctx = { toolCallId: "c1", toolName: "x", requestContext: {} };
    for (const tool of [calendarUpdateEventTool, calendarDeleteEventTool]) {
      expect(await tool.beforeApproval!({ eventId: "Dinner with Dave" }, ctx)).toMatchObject({
        proceed: false,
        output: { error: expect.stringMatching(/^NOT DONE\. No event has the id/) },
      });
      expect(await tool.beforeApproval!({ eventId: "w3" }, ctx)).toBeUndefined();
    }
  });

  it("moves an event and keeps its length", async () => {
    let patch: Record<string, unknown> | undefined;
    google.on("GET", /\/calendars\/primary\/events\/w3$/, () =>
      timed("w3", "Lunch with Kim", "2026-12-21T12:00:00Z", "2026-12-21T13:30:00Z"),
    );
    google.on("PATCH", /\/calendars\/primary\/events\/w3$/, (req) => {
      patch = req.json() as Record<string, unknown>;
      return { ...timed("w3", "Lunch with Kim", "", ""), ...(patch as object) };
    });
    const result = await run<CalendarChangeResult>(calendarUpdateEventTool, {
      eventId: "w3",
      start: "2026-12-22T12:30",
      account: "work",
    });
    expect(patch).toEqual({
      start: { dateTime: "2026-12-22T12:30:00.000Z", timeZone: "Europe/London" },
      end: { dateTime: "2026-12-22T14:00:00.000Z", timeZone: "Europe/London" },
    });
    expect(result.event?.start).toBe("Tue 22 Dec 2026, 12:30");
  });

  it("answers an invitation, and says so when there's none", async () => {
    let patch: { attendees: GcalAttendee[] } | undefined;
    google.on("GET", /\/events\/inv1$/, () =>
      timed("inv1", "Quarterly", "2026-12-23T10:00:00Z", "2026-12-23T11:00:00Z", {
        organizer: { email: "boss@work.example", displayName: "The Boss" },
        attendees: [
          { email: "boss@work.example", organizer: true, responseStatus: "accepted" },
          { email: WORK, self: true, responseStatus: "needsAction" },
        ],
      }),
    );
    google.on("PATCH", /\/events\/inv1$/, (req) => {
      patch = req.json() as typeof patch;
      return timed("inv1", "Quarterly", "2026-12-23T10:00:00Z", "2026-12-23T11:00:00Z", patch);
    });
    const result = await run<CalendarChangeResult>(calendarRespondTool, {
      eventId: "inv1",
      response: "tentative",
      comment: "Might be late",
      account: "work",
    });
    expect(patch?.attendees).toEqual([
      { email: "boss@work.example", organizer: true, responseStatus: "accepted" },
      { email: WORK, self: true, responseStatus: "tentative", comment: "Might be late" },
    ]);
    expect(result).toMatchObject({ response: "tentative", event: { myResponse: "tentative" } });

    google.on("GET", /\/events\/mine$/, () =>
      timed("mine", "Gym", "2026-12-23T07:00:00Z", "2026-12-23T08:00:00Z"),
    );
    const none = await run<CalendarChangeResult>(calendarRespondTool, {
      eventId: "mine",
      response: "declined",
    });
    expect(none.error).toContain("isn't a guest");
  });

  it("deletes an event without emailing anyone when it has no guests", async () => {
    let query: URLSearchParams | undefined;
    google.on("GET", /\/events\/h1$/, () =>
      timed("h1", "Dentist", "2026-12-21T10:00:00Z", "2026-12-21T12:00:00Z"),
    );
    google.on("DELETE", /\/events\/h1$/, (req) => {
      query = req.url.searchParams;
      return new Response(null, { status: 204 });
    });
    const result = await run<CalendarChangeResult>(calendarDeleteEventTool, {
      eventId: "h1",
      account: HOME,
    });
    expect(query?.get("sendUpdates")).toBe("none");
    expect(result).toMatchObject({ deleted: true, account: HOME, event: { title: "Dentist" } });
  });

  it("asks before any change, and explains times it can't read", async () => {
    for (const tool of [
      calendarCreateEventTool,
      calendarUpdateEventTool,
      calendarDeleteEventTool,
      calendarRespondTool,
    ]) {
      expect(tool.requireApproval).toBe(true);
    }
    for (const tool of [
      calendarListEventsTool,
      calendarFindFreeTimeTool,
      calendarListCalendarsTool,
    ]) {
      expect(tool.requireApproval).toBeFalsy();
    }
    const bad = await run<CalendarEventsResult>(calendarListEventsTool, {
      timeMin: "tomorrow morning",
    });
    expect(bad.error).toContain("isn't a date or time");
    const backwards = await run<CalendarEventsResult>(calendarListEventsTool, {
      timeMin: "2026-12-22",
      timeMax: "2026-12-21T10:00",
    });
    expect(backwards.error).toContain("after its start");
  });
});
