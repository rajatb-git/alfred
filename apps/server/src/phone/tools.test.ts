import type { PhoneResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildTools } from "../agent/toolsets";
import { clearAccessTokens } from "../google/client";
import { setConsentOverride } from "../google/consent-override";
import { setGoogleFetch } from "../google/http";
import { googleRoutes } from "../google/routes";
import { installFakeGoogle } from "../testing/fake-google-world";
import { createHarness } from "../testing/harness";
import "../tools";
import { numberOf } from "./tools";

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
  { names: [{ displayName: "Quiet Quinn" }], emailAddresses: [{ value: "q@example.com" }] },
];

async function setup() {
  const h = await createHarness({ routes: [googleRoutes] });
  const { google } = installFakeGoogle(h.services.config);
  clearAccessTokens();
  const { url } = await (await h.request("/api/google/connect")).json();
  await h.request(url);
  setGoogleFetch(((input: string, init?: RequestInit) =>
    input.startsWith("https://people.googleapis.com/")
      ? Promise.resolve(Response.json({ connections: PEOPLE }))
      : google.fetcher(input, init)) as never);
  const tools = await buildTools(ON_PHONE);
  const use = (name: string, input: object) =>
    tools[name].execute(input, {}) as Promise<PhoneResult>;
  return { use };
}

describe("whose number it is", () => {
  it("takes a number as it's said, and the one number that fits", async () => {
    await setup();
    expect(await numberOf("+1 (555) 010-0199")).toMatchObject({ number: "+15550100199" });
    expect(await numberOf("sam carter")).toMatchObject({ number: "5550100111" });
    // With several, a text or a call goes to the mobile.
    expect(await numberOf("Priya")).toMatchObject({ number: "+15550100144" });
    expect(await numberOf("Priya", "work")).toMatchObject({ number: "+15550100133" });
  });

  it("asks when it could be someone or something else, and never guesses", async () => {
    await setup();
    const problem = async (who: string, kind?: string) =>
      ((await numberOf(who, kind)) as { problem: string }).problem;
    expect(await problem("Sam")).toBe("Ask which one they mean: Sam Carter, Sam Lee.");
    expect(await problem("dentist")).toMatch(/^Ask which of Dentist's numbers: /);
    expect(await problem("Sam Carter", "work")).toMatch(/no work number for Sam Carter/);
    expect(await problem("Quinn")).toBe("Quiet Quinn has no number in their contacts.");
    expect(await problem("Zelda")).toMatch(/^Nobody called Zelda/);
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
      "An alarm for 6:05 AM every Monday and Friday",
    ]);
    expect(await told(TOOL.phoneTimer, { minutes: 90, label: "Bread" })).toEqual([
      { do: "timer", seconds: 5400, label: "Bread" },
      "A timer for 1 hour and 30 minutes",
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
      "Do not disturb on",
    ]);
  });

  it("does nothing when something's missing, and says so", async () => {
    const { use } = await setup();
    expect(await use(TOOL.phoneCall, { who: "Sam" })).toEqual({
      error: "NOT CALLED. Ask which one they mean: Sam Carter, Sam Lee.",
    });
    expect((await use(TOOL.phoneTimer, {})).error).toMatch(/how long/);
    expect((await use(TOOL.phoneSet, { setting: "flashlight", to: "blue" })).error).toBeTruthy();
    expect((await use(TOOL.phoneMusic, {})).error).toBeTruthy();
  });

  it("has these only on the phone", async () => {
    await setup();
    const names = Object.keys(await buildTools({ ...ON_PHONE, onPhone: false }));
    expect(names.filter((name) => name.startsWith("phone_"))).toEqual([]);
  });
});
