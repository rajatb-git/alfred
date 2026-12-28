import { TOOL } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { clearAccessTokens } from "../google/client";
import { setConsentOverride } from "../google/consent-override";
import { setGoogleFetch } from "../google/http";
import { googleRoutes } from "../google/routes";
import { FAKE_IDENTITIES, installFakeGoogle } from "../testing/fake-google-world";
import { createHarness } from "../testing/harness";
import { inWords, type SpokenInput } from "./in-words";

const [home, work] = FAKE_IDENTITIES.map(({ email }) => email);
const DAY = "\\w+, \\w+ \\d+";

afterEach(() => {
  setGoogleFetch(null);
  setConsentOverride(null);
});

async function setup() {
  const h = await createHarness({ routes: [googleRoutes] });
  installFakeGoogle(h.services.config);
  clearAccessTokens();
  for (const _ of FAKE_IDENTITIES) {
    const { url } = await (await h.request("/api/google/connect")).json();
    await h.request(url);
  }
  return (tool: string, input: SpokenInput) => inWords(tool, input, "Europe/London");
}

describe("what's said before a yes", () => {
  it("names the event and when it is, and who gets an email about it", async () => {
    const say = await setup();
    const climbing = { eventId: "e-climb", account: home };
    expect(await say(TOOL.calendarDeleteEvent, climbing)).toMatch(
      new RegExp(`^Climbing, ${DAY} at 6:30 PM\\. $`),
    );
    const review = { eventId: "e-review", account: work };
    expect(await say(TOOL.calendarDeleteEvent, review)).toMatch(
      new RegExp(
        `^Design review: onboarding, ${DAY} at 11:00 AM\\. Its guest gets an email about it\\. $`,
      ),
    );
    const quietly = { ...review, notifyAttendees: false };
    expect(await say(TOOL.calendarDeleteEvent, quietly)).not.toContain("email");
    const moved = { ...review, start: "2027-01-09T14:00", end: "2027-01-09T15:00" };
    expect(await say(TOOL.calendarUpdateEvent, moved)).toMatch(
      /It would be moved to Saturday, January 9 at 2:00 PM, until 3:00 PM\. Its guest gets/,
    );
  });

  it("says a new event without the day twice, or a whole postal address", async () => {
    const say = await setup();
    const dinner = {
      summary: "Dinner w/ Priya",
      start: "2027-01-08T19:00",
      end: "2027-01-08T21:00",
      location: "Thai Orchid, 1423 N Clark St, Chicago, IL 60610, USA",
      attendees: ["Priya Nair <priya@example.com>"],
    };
    expect(await say(TOOL.calendarCreateEvent, dinner)).toBe(
      "Dinner w/ Priya, Friday, January 8 at 7:00 PM until 9:00 PM at Thai Orchid, 1423 N Clark St. It invites Priya Nair. ",
    );
    const trip = { summary: "Lisbon", start: "2027-01-08", end: "2027-01-10" };
    expect(await say(TOOL.calendarCreateEvent, trip)).toBe(
      "Lisbon, Friday, January 8 until Sunday, January 10. ",
    );
  });

  it("says all of a short email, and how much more there is of a long one", async () => {
    const say = await setup();
    const mail = { to: "sam@example.com", subject: "Lunch", body: "See https://example.com/x?y=1" };
    expect(await say(TOOL.gmailSend, mail)).toBe(
      "This email goes to sam@example.com. The subject: Lunch. It says: See a link. ",
    );
    const long = { ...mail, body: "word ".repeat(200) };
    expect(await say(TOOL.gmailSend, long)).toMatch(
      /word\. And 80 more words, which are in the chat\. $/,
    );
    // An address that was given with a name is said, as it may be the wrong one.
    const named = { ...mail, to: "Sam <sam@example.org>" };
    expect(await say(TOOL.gmailSend, named)).toContain("goes to Sam sam@example.org. ");
    expect(await say(TOOL.gmailReply, { threadId: "t-lunch", account: home, body: "Yes" })).toBe(
      "This reply goes to Mum. It says: Yes. ",
    );
  });

  it("names the to-do", async () => {
    const say = await setup();
    const task = { taskId: "ht2", listId: "home-list", account: home };
    expect(await say(TOOL.tasksDelete, task)).toBe("The to-do Buy wrapping paper. ");
  });
});
