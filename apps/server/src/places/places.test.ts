import type { DriveResult, PlacesResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setHomeFetch } from "../home/connection";
import { homeRoutes } from "../home/routes";
import { installFakeHomeAssistant } from "../testing/fake-home-assistant";
import { fakeWeb } from "../testing/fake-web";
import { createHarness, json } from "../testing/harness";
import { clearLive } from "../trips/live";
import { tripRoutes } from "../trips/routes";
import { setWebOverride } from "../web/override";
import { readPage } from "../web/read-page";
import { videoIdOf } from "../web/youtube";
import { placesDriveTool, placesFindTool } from "./tools";

let posted: { url: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  posted = [];
  clearLive();
  installFakeHomeAssistant();
  setWebOverride({
    ...fakeWeb,
    fetch: async (url, options) => {
      if (options?.body) posted.push({ url, body: JSON.parse(options.body) });
      return fakeWeb.fetch(url, options);
    },
  });
});
afterEach(() => {
  setWebOverride({});
  setHomeFetch(null);
});

async function setup({ home = true, key = true } = {}) {
  const h = await createHarness({ routes: [homeRoutes, tripRoutes] });
  if (home) {
    await h.request("/api/home", { ...json({ url: "http://ha:8123", token: "x" }), method: "PUT" });
  }
  if (key) {
    await h.request("/api/travel-time", { ...json({ key: "good" }), method: "PUT" });
  }
  posted = [];
}
const find = (input: object) =>
  placesFindTool.execute!(input as never, {} as never) as Promise<PlacesResult>;
const drive = (to: string) => placesDriveTool.execute!({ to }, {} as never) as Promise<DriveResult>;

describe("finding places", () => {
  it("looks near the owner, and says how many people rated each", async () => {
    await setup();
    const { places } = await find({ query: "Thai food", openNow: true });
    expect(places).toEqual([
      {
        name: "Lotus Kitchen",
        kind: "Thai Restaurant",
        address: "12 Elm St, Fernhill",
        rating: 4.6,
        reviews: 1240,
        openNow: true,
        phone: "(555) 010-0142",
        miles: 0.9,
        url: "https://maps.google.com/?cid=1",
      },
    ]);
    expect(posted[0]?.body).toMatchObject({
      textQuery: "Thai food",
      openNow: true,
      locationBias: { circle: { center: { latitude: 41.88, longitude: -87.63 } } },
    });
  });

  it("says when it doesn't know where the owner is, or has no key", async () => {
    await setup({ home: false });
    expect((await find({ query: "Thai food" })).note).toMatch(/may not be near them/);
    await setup({ key: false });
    expect((await find({ query: "Thai food" })).error).toMatch(/Add a Google Maps key/);
  });
});

describe("how long a drive takes", () => {
  it("knows Home Assistant's zones, and asks for the address of one it doesn't have", async () => {
    await setup();
    const work = await drive("my work");
    expect(work.answer).toBe(
      "The drive from home to Work takes 48 minutes now (34 with no traffic), 21 miles by I-90 W.",
    );
    expect(posted.at(-1)?.body.destination).toEqual({
      location: { latLng: { latitude: 41.8786, longitude: -87.6403 } },
    });
    const { searchParams } = new URL(work.drive!.rides!.uber);
    expect(searchParams.get("dropoff[latitude]")).toBe("41.8786");
    expect(work.drive?.rides?.lyft).toMatch(/^https:\/\/lyft\.com\/ride\?id=lyft&destination/);
    posted = [];
    expect((await drive("the gym")).error).toMatch(/no zone called gym. Ask them for the address/);
    expect(posted).toEqual([]);
  });

  it("says which address it found for a place", async () => {
    await setup();
    const found = await drive("Lotus Kitchen");
    expect(found.address).toBe("12 Elm St, Fernhill");
    expect(found.answer).toMatch(/^The drive from home to Lotus Kitchen takes 48 minutes/);
    expect((await drive("Lotus Kitchen")).drive?.navigateUrl).toContain("destination=41.89");
  });
});

describe("YouTube links", () => {
  it("gives the title, and says it can't tell what's said in the video", async () => {
    expect(videoIdOf("https://www.youtube.com/watch?list=x&v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(videoIdOf("https://youtu.be/dQw4w9WgXcQ?t=3")).toBe("dQw4w9WgXcQ");
    expect(videoIdOf("https://www.youtube.com/@channel")).toBeUndefined();
    expect(videoIdOf("https://example.com/watch?v=dQw4w9WgXcQ")).toBeUndefined();

    await setup();
    let sent = "";
    setWebOverride({
      fetch: async (url, options) => {
        const isAbout = url.includes("oembed");
        if (!isAbout) sent = `${url} ${new Headers(options?.headers).get("x-goog-api-key")}`;
        const snippet = { description: "0:00 Mixing\n4:10 Baking" };
        const answer = isAbout
          ? { title: "Sourdough", author_name: "Fern Bakes" }
          : { items: [{ snippet }] };
        const page = await fakeWeb.fetch("https://en.wikipedia.org/x");
        return { ...page, body: Buffer.from(JSON.stringify(answer)) };
      },
    });
    const video = await readPage("https://youtu.be/dQw4w9WgXcQ");
    expect(video.title).toBe("Sourdough");
    expect(video.content).toContain("4:10 Baking");
    expect(video.content).toContain("can't watch it or read its captions");
    // The key goes in a header, where no log of addresses has it.
    expect(sent).toMatch(/videos\?part=snippet&id=dQw4w9WgXcQ good$/);
  });
});
