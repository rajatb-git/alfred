import type {
  CalendarEventsResult,
  CalendarEventView,
  GmailSearchResult,
  ReplyPreview,
  SentMailResult,
} from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../agent/context";
import { FAKE_IDENTITIES, installFakeGoogle } from "../testing/fake-google-world";
import { createHarness } from "../testing/harness";
import { calendarCreateEventTool, listEvents } from "./calendar/tools";
import { clearAccessTokens } from "./client";
import { setConsentOverride } from "./consent-override";
import { gmailReplyTool, gmailSearchTool } from "./gmail/tools";
import { setGoogleFetch } from "./http";
import { googlePreviewRoutes } from "./preview-routes";
import { googleRoutes } from "./routes";

const ctx = makeRequestContext({
  threadId: "t",
  modelId: "fake",
  think: false,
  toolsets: ["gmail", "calendar"],
  timezone: "Europe/London",
  now: new Date(),
});
// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown) =>
  tool.execute(input, { requestContext: ctx }) as Promise<T>;

afterEach(() => {
  setGoogleFetch(null);
  setConsentOverride(null);
});

async function connectedWorld() {
  const h = await createHarness({ routes: [googleRoutes, googlePreviewRoutes] });
  installFakeGoogle(h.services.config);
  clearAccessTokens();
  for (let i = 0; i < 2; i++) {
    const { url } = await (await h.request("/api/google/connect")).json();
    expect(url).toMatch(/^\/auth\/google\/callback\?code=good-code&state=/);
    const done = await h.request(url);
    expect(done.headers.get("location")).toBe(
      `/settings/accounts?connected=${encodeURIComponent(FAKE_IDENTITIES[i]!.email)}`,
    );
  }
  return h;
}

describe("fake mode's Google", () => {
  it("connects the pretend accounts without leaving Alfred", async () => {
    const h = await connectedWorld();
    const status = await (await h.request("/api/google/status")).json();
    expect(status.configured).toBe(true);
    const accounts = await (await h.request("/api/google/accounts")).json();
    expect(accounts.map((a: { email: string }) => a.email)).toEqual(
      FAKE_IDENTITIES.map((i) => i.email),
    );
  });

  it("reconnects an account named by its email, as Settings sends it", async () => {
    const h = await connectedWorld();
    const [home] = FAKE_IDENTITIES;
    const query = new URLSearchParams({ account: home!.email });
    const { url } = await (await h.request(`/api/google/connect?${query}`)).json();
    const done = await h.request(url);
    expect(done.headers.get("location")).toBe(
      `/settings/accounts?connected=${encodeURIComponent(home!.email)}`,
    );
    const accounts = await (await h.request("/api/google/accounts")).json();
    expect(accounts).toHaveLength(2);
  });

  it("has unread mail in both accounts and a reply lands in its thread", async () => {
    const h = await connectedWorld();
    const unread = await run<GmailSearchResult>(gmailSearchTool, { query: "is:unread" });
    expect(new Set(unread.results.map((r) => r.account)).size).toBe(2);
    expect(unread.results[0]!.subject).toBe("Re: Sunday lunch");

    const preview = (await (
      await h.request("/api/google/reply-preview?threadId=t-lunch&account=alex@fernhill.example")
    ).json()) as ReplyPreview;
    expect(preview).toEqual({
      account: "alex@fernhill.example",
      threadId: "t-lunch",
      to: ["Mum <mum@fernhill.example>"],
      cc: [],
      subject: "Re: Sunday lunch",
    });
    const sent = await run<SentMailResult>(gmailReplyTool, {
      threadId: "t-lunch",
      body: "We'll be there, chairs and all.",
      account: "alex@fernhill.example",
    });
    expect(sent).toMatchObject({ threadId: "t-lunch", subject: "Re: Sunday lunch" });
    const again = await run<GmailSearchResult>(gmailSearchTool, {
      query: "chairs and all",
      account: "alex@fernhill.example",
    });
    expect(again.results.map((r) => r.threadId)).toEqual(["t-lunch"]);
  });

  it("has today's calendar, and new events show up in it", async () => {
    const h = await connectedWorld();
    const today = await listEvents(
      {
        timeMin: new Date().toISOString().slice(0, 10),
        timeMax: new Date().toISOString().slice(0, 10),
      },
      { timeZone: "Europe/London", now: Date.now() },
    );
    expect(today.events.map((e) => e.title)).toContain("Studio standup");
    const made = await run<{ event: CalendarEventView }>(calendarCreateEventTool, {
      summary: "Call the plumber",
      start: new Date(Date.now() + 86_400_000).toISOString(),
      durationMinutes: 15,
    });
    const event = (await (
      await h.request(`/api/google/event?eventId=${made.event.id}&tz=Europe/London`)
    ).json()) as CalendarEventView;
    expect(event).toMatchObject({ title: "Call the plumber", color: "#C9A45C" });
    const week: CalendarEventsResult = await listEvents(
      {},
      { timeZone: "Europe/London", now: Date.now() },
    );
    expect(week.events.map((e) => e.title)).toContain("Call the plumber");
  });
});
