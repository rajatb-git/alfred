import type { PhoneResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../agent/context";
import { buildTools } from "../agent/toolsets";
import { clearAccessTokens } from "../google/client";
import { setConsentOverride } from "../google/consent-override";
import { setGoogleFetch } from "../google/http";
import { googleRoutes } from "../google/routes";
import { installFakeGoogle } from "../testing/fake-google-world";
import { createHarness } from "../testing/harness";
import "../tools";
import { messageFrom, numberOf } from "./tools";

afterEach(() => {
  setGoogleFetch(null);
  setConsentOverride(null);
});

const ON_PHONE = {
  threadId: "t",
  modelId: "m",
  think: false,
  toolsets: [],
  timezone: "UTC",
  now: new Date(),
  onPhone: true,
};

const phone = (value: string, type?: string) => ({ value, type });
const PEOPLE = [
  { names: [{ displayName: "Sam Carter" }], phoneNumbers: [phone("(555) 010-0111", "mobile")] },
  { names: [{ displayName: "Sam Lee" }], phoneNumbers: [phone("+1 555 010 0122", "home")] },
  {
    names: [{ displayName: "Priya Shah" }],
    phoneNumbers: [phone("+1 555 010 0133", "work"), phone("+1 555-010-0144", "mobile")],
  },
  {
    names: [{ displayName: "Dentist" }],
    phoneNumbers: [phone("+1 555 010 0155"), phone("+1 555 010 0166")],
  },
  { names: [{ displayName: "Mom" }], phoneNumbers: [phone("+1 555 010 0177", "mobile")] },
  { names: [{ displayName: "Mom's Book Club" }], phoneNumbers: [phone("+1 555 010 0188")] },
  { names: [{ displayName: "Quiet Quinn" }], emailAddresses: [{ value: "q@example.com" }] },
];

async function setup() {
  const h = await createHarness({ routes: [googleRoutes] });
  const { google } = installFakeGoogle(h.services.config);
  clearAccessTokens();
  const { url } = await (await h.request("/api/google/connect")).json();
  await h.request(url);
  setGoogleFetch(async (url, init) =>
    url.startsWith("https://people.googleapis.com/")
      ? Response.json({ connections: PEOPLE })
      : google.fetcher(url, init),
  );
  const tools = await buildTools(ON_PHONE);
  const use = (name: string, input: object, more: object = {}) =>
    tools[name].execute(input, {
      requestContext: makeRequestContext({ ...ON_PHONE, ...more }),
    }) as Promise<PhoneResult>;
  return { use };
}

describe("whose number it is", () => {
  it("takes a number as it's said, and the one number that fits", async () => {
    await setup();
    expect(await numberOf("+1 (555) 010-0199")).toMatchObject({ number: "+15550100199" });
    expect(await numberOf("sam carter")).toMatchObject({ number: "5550100111" });
    expect(await numberOf("mom")).toMatchObject({ name: "Mom" });
    // With several, a text or a call goes to the mobile.
    expect(await numberOf("Priya")).toMatchObject({ number: "+15550100144" });
    expect(await numberOf("Priya", "work")).toMatchObject({ number: "+15550100133" });
  });

  it("asks when it could be someone or something else, and never guesses", async () => {
    await setup();
    const problem = async (who: string, kind?: string) =>
      ((await numberOf(who, kind)) as { problem: string }).problem;
    expect(await problem("Sam")).toBe("Ask which one they mean: Sam Carter, Sam Lee.");
    expect(await problem("Pri")).toBe(
      "Nobody is called just Pri. Ask whether they mean Priya Shah.",
    );
    expect(await problem("dentist")).toMatch(/^Ask which of Dentist's numbers: /);
    expect(await problem("Sam Carter", "work")).toMatch(/no work number for Sam Carter/);
    expect(await problem("Quinn")).toBe("Quiet Quinn has no number in their contacts.");
    expect(await problem("Zelda")).toMatch(/^Nobody called Zelda/);
  });
});

describe("which message is answered", () => {
  it("goes by whole names, and by a group's whole name", () => {
    const one = (from: string, group?: string) => ({
      key: from,
      app: "WhatsApp",
      from: group ? `${from} in ${group}` : from,
      group,
      texts: ["Hi"],
      isMessage: true,
      canReply: true,
    });
    const club = one("Dana", "Mom's Book Club");
    expect(messageFrom([club], "Mom")).toEqual({ message: undefined });
    expect(messageFrom([club], "the Mom's book club group").message).toBe(club);
    expect(messageFrom([club], "Dana").problem).toMatch(/for the group Mom's Book Club, where/);
    expect(messageFrom([club, one("Dana")], "Dana").message?.key).toBe("Dana");
    expect(messageFrom([one("Samantha Lee")], "Sam")).toEqual({ message: undefined });
  });

  it("is only one in WhatsApp when they say WhatsApp, and none when they want a text", () => {
    const sam = { key: "s", from: "Sam", texts: ["Hi"], isMessage: true, canReply: true };
    const onSignal = { ...sam, app: "Signal" };
    const onWhatsapp = { ...sam, key: "w", app: "WhatsApp" };
    expect(messageFrom([onSignal], "Sam", "", "whatsapp").message).toBeUndefined();
    expect(messageFrom([onSignal, onWhatsapp], "Sam", "", "whatsapp").message).toBe(onWhatsapp);
    expect(messageFrom([onWhatsapp], "Sam", "", "sms")).toEqual({});
    // Someone who wrote in a group gets it in their own chat, unless that message was read out.
    const club = { ...onWhatsapp, from: "Sam in Book Club", group: "Book Club" };
    expect(messageFrom([club], "Sam", "", "whatsapp")).toEqual({});
    const heard = "Sam in Book Club on WhatsApp: Hi";
    expect(messageFrom([club], "Sam", heard, "whatsapp").message).toBe(club);
  });
});

describe("what the phone is told to do", () => {
  it("works out calls, alarms, timers, music, apps and settings", async () => {
    const { use } = await setup();
    const told = async (name: string, input: object) => {
      const { action, says } = await use(name, input);
      return [action, says];
    };
    expect(await told(TOOL.phoneCall, { who: "sam lee" })).toEqual([
      { do: "call", number: "+15550100122" },
      "Calling Sam Lee",
    ]);
    expect(await told(TOOL.phoneAlarm, { time: "6:05", days: ["monday", "friday"] })).toEqual([
      { do: "alarm", hour: 6, minute: 5, days: [1, 5] },
      "Setting an alarm for 6:05 AM every Monday and Friday",
    ]);
    expect(await told(TOOL.phoneTimer, { minutes: 90, label: "Bread" })).toEqual([
      { do: "timer", seconds: 5400, label: "Bread" },
      "Starting a timer for 1 hour and 30 minutes",
    ]);
    expect(await told(TOOL.phoneMusic, { play: "Miles Davis" })).toEqual([
      { do: "play", what: "Miles Davis" },
      "Playing Miles Davis",
    ]);
    expect((await told(TOOL.phoneMusic, { control: "pause" }))[0]).toEqual({
      do: "music",
      control: "pause",
    });
    const volume = async (to: string) =>
      (await told(TOOL.phoneSet, { setting: "volume", to }))[0] as { to: unknown };
    expect((await volume("40%")).to).toBe(40);
    expect((await volume("150")).to).toBe(100);
    expect((await volume("mute")).to).toBe(0);
    expect((await volume("Up")).to).toBe("up");
    expect(await told(TOOL.phoneSet, { setting: "do_not_disturb", to: "on" })).toEqual([
      { do: "disturb", isOn: true },
      "Turning on do not disturb",
    ]);
  });

  it("opens a new WhatsApp message for them to send, and calls nobody there", async () => {
    const { use } = await setup();
    const birthday = { text: "Happy birthday!", via: "whatsapp" };
    const opened = await use(TOOL.phoneText, { to: "Priya", ...birthday });
    expect(opened).toMatchObject({
      action: {
        do: "whatsapp",
        number: "+15550100144",
        name: "Priya Shah",
        text: "Happy birthday!",
      },
      says: expect.stringMatching(/^I can't press send in WhatsApp, .* message to Priya Shah/),
      note: expect.stringMatching(/^NOT SENT\./),
    });
    expect(await use(TOOL.phoneText, { to: "Sam", ...birthday })).toEqual({
      error: "NOT SENT. Ask which one they mean: Sam Carter, Sam Lee.",
    });
    const call = await use(TOOL.phoneCall, { who: "Priya", onWhatsapp: true });
    expect(call).toEqual({ error: expect.stringMatching(/^NOT CALLED\. Alfred can't call on/) });
  });

  it("says that it can't change what's set, and opens the clock or Maps for it", async () => {
    const { use } = await setup();
    const alarm = await use(TOOL.phoneAlarm, { time: "06:00", change: true });
    expect(alarm).toMatchObject({ action: { do: "clock", show: "alarms" } });
    expect(alarm.note).toContain("NOTHING WAS CHANGED OR CANCELLED");
    expect((await use(TOOL.phoneTimer, { minutes: 5, change: true })).action).toEqual({
      do: "clock",
      show: "timers",
    });
    expect((await use(TOOL.phoneNavigate, { stop: true })).note).toContain("STILL RUNNING");
    expect((await use(TOOL.phoneNavigate, { to: "Priya's house" })).error).toMatch(/address/);
  });

  it("sets an alarm for one day only when the clock can, and asks otherwise", async () => {
    const { use } = await setup();
    // Friday evening in Chicago.
    const now = new Date("2027-01-09T03:00:00Z");
    const alarm = (said: string, day?: string, time = "08:00") =>
      use(
        TOOL.phoneAlarm,
        { time, ...(day && { days: [day] }) },
        { said, now, timezone: "America/Chicago" },
      );
    const once = await alarm("wake me at 8 on Saturday", "saturday");
    expect(once.action).toEqual({ do: "alarm", hour: 8, minute: 0 });
    expect((await alarm("an alarm for 8 on Sunday", "sunday")).error).toMatch(/every sunday, or/);
    const weekly = await alarm("an alarm for 8 every Sunday", "sunday");
    expect(weekly.action).toMatchObject({ days: [0] });
    // At 9 in the evening, the next 11:59 PM is today's.
    const late = await alarm("an alarm for 11:59 PM tomorrow", undefined, "23:59");
    expect(late.error).toMatch(/which is today/);
    expect((await alarm("an alarm for 8 tomorrow")).action).toMatchObject({ hour: 8 });
    const skipped = await alarm("skip the 8 AM alarm tomorrow");
    expect(skipped.action).toEqual({ do: "clock", show: "alarms" });
  });

  it("does nothing when something's missing, and says so", async () => {
    const { use } = await setup();
    expect(await use(TOOL.phoneCall, { who: "Sam" })).toEqual({
      error: "NOT CALLED. Ask which one they mean: Sam Carter, Sam Lee.",
    });
    expect((await use(TOOL.phoneTimer, {})).error).toMatch(/how long/);
    const email = { to: "sam@example.com", text: "Hello" };
    expect((await use(TOOL.phoneText, email)).error).toMatch(/use gmail_send/);
    expect((await use(TOOL.phoneSet, { setting: "flashlight", to: "blue" })).error).toBeTruthy();
    expect((await use(TOOL.phoneMusic, {})).error).toBeTruthy();
  });

  it("has these only on the phone", async () => {
    await setup();
    const names = Object.keys(await buildTools({ ...ON_PHONE, onPhone: false }));
    expect(names.filter((name) => name.startsWith("phone_"))).toEqual([]);
  });
});
