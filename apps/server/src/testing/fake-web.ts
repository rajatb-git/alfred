import { FetchError } from "../web/http";
import type { WebOverride } from "../web/override";
import { fakeTmdb } from "./fake-tmdb";

type FakePage = { url: string; title: string; siteName: string; snippet: string; content: string };

/** Three small pages about sourdough starters, served instead of the web in fake mode. */
const FAKE_PAGES: FakePage[] = [
  {
    url: "https://bread-notes.example/keeping-a-starter",
    title: "Keeping a sourdough starter alive",
    siteName: "Bread Notes",
    snippet: "Feed a starter equal weights of flour and water once a day at room temperature.",
    content:
      "A sourdough starter is a culture of wild yeast and bacteria.\n\nFeed it equal weights of flour and water once a day when it lives at room temperature. In the fridge, once a week is enough.\n\nA healthy starter doubles within six to eight hours of a feed and smells pleasantly sour.",
  },
  {
    url: "https://kitchen-science.example/fermentation-temperature",
    title: "How temperature changes fermentation",
    siteName: "Kitchen Science",
    snippet: "Yeast is most active between 24 and 28 °C; below 20 °C a starter slows right down.",
    content:
      "Fermentation speed depends mostly on temperature.\n\nWild yeast is most active between 24 and 28 °C. Below 20 °C a starter slows right down, and above 32 °C the bacteria take over and it turns sharp.\n\nA warm spot, such as the top of the fridge, often helps a sluggish starter.",
  },
  {
    url: "https://baking-forum.example/threads/sluggish-starter",
    title: "Why is my starter sluggish?",
    siteName: "Baking Forum",
    snippet: "Most sluggish starters are too cold or fed with bleached flour.",
    content:
      "Most sluggish starters are simply too cold, or are fed with bleached white flour.\n\nSwitching to a feed with some wholemeal rye usually brings a starter back within two or three days.",
  },
];

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The manual of a pretend espresso machine; "Lumo EM500" is its model. */
export const FAKE_MANUAL_URL = "https://lumo-coffee.example/manuals/em500.pdf";
const FAKE_MANUAL = [
  "Lumo EM500 espresso machine\nInstruction manual",
  "Making espresso\nFill the tank. Wait for the light to stop flashing. Press 1 CUP.",
  "Cleaning cycle\nThe CLEAN ME light shows after 200 cups.\n1. Put the cleaning disc and one tablet in the filter basket.\n2. Lock the portafilter in.\n3. Hold 1 CUP and 2 CUP for 5 seconds.",
  "Descaling\nDescale every 3 months. Remove the water filter first.",
  // As long as a real one, or it passes for a leaflet.
  "Warranty terms and conditions apply.\n".repeat(60),
  "Warranty terms and conditions apply.\n".repeat(60),
];

export const fakeWeb: Required<WebOverride> = {
  fetch: async (url, options) => {
    const answer = (contentType: string, body: Buffer) => ({
      url,
      status: 200,
      contentType,
      body,
      truncated: false,
    });
    const json = (value: unknown) => answer("application/json", Buffer.from(JSON.stringify(value)));
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === "geocoding-api.open-meteo.com") {
      return json({ results: [{ latitude: 38.7, longitude: -9.1, country: "Portugal" }] });
    }
    // The forecast from now on: 50°F and cloudy, with rain from three hours on.
    if (hostname === "api.open-meteo.com" && searchParams.has("current")) {
      const from = Math.floor(Date.now() / 3_600_000) * 3_600_000;
      const hours = Array.from({ length: 96 }, (_, i) =>
        new Date(from + (i - 24) * 3_600_000).toISOString().slice(0, 16),
      );
      const days = [0, 1, 2, 3].map((i) =>
        new Date(from + i * 86_400_000).toISOString().slice(0, 10),
      );
      return json({
        current: {
          time: hours[24],
          temperature_2m: 10,
          apparent_temperature: 7,
          weather_code: 3,
          wind_speed_10m: 20,
          wind_gusts_10m: 45,
        },
        hourly: {
          time: hours,
          temperature_2m: hours.map(() => 10),
          weather_code: hours.map((_, i) => (i < 27 ? 3 : 61)),
          precipitation_probability: hours.map((_, i) => (i < 27 ? 10 : 80)),
        },
        daily: {
          time: days,
          temperature_2m_max: days.map((_, i) => 12 + i),
          temperature_2m_min: days.map(() => 4),
          weather_code: days.map((_, i) => (i ? 1 : 61)),
          precipitation_probability_max: days.map((_, i) => (i ? 5 : 80)),
          wind_gusts_10m_max: days.map(() => 30),
          sunrise: days.map((day) => `${day}T07:15`),
          sunset: days.map((day) => `${day}T16:23`),
        },
      });
    }
    // An alert in Chicago, and none anywhere else in the US.
    if (hostname === "api.weather.gov") {
      const [latitude, longitude] = searchParams.get("point")!.split(",").map(Number);
      if (longitude! > -60) return { ...json({ title: "Invalid Parameter" }), status: 400 };
      const ends = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 14);
      const properties = {
        event: "Winter Storm Warning",
        ends: `${ends}00:00-06:00`,
        instruction: "Travel only\nif you must.",
      };
      return json({ features: Math.abs(latitude! - 41.9) < 0.3 ? [{ properties }] : [] });
    }
    if (hostname === "aviationweather.gov") {
      const now = Math.floor(Date.now() / 1000);
      const sky = { timeFrom: now - 3600, timeTo: now + 2 * 86_400, visib: "6+", clouds: [] };
      return json([
        {
          fcsts: [
            { ...sky, wgst: 32, clouds: [{ cover: "OVC", base: 700 }] },
            { ...sky, fcstChange: "PROB", wxString: "-SN" },
          ],
        },
      ]);
    }
    if (hostname.endsWith("open-meteo.com")) {
      const time: string[] = [];
      const last = searchParams.get("end_date")!;
      for (let ms = Date.parse(searchParams.get("start_date")!); ms <= Date.parse(last); ) {
        time.push(new Date(ms).toISOString().slice(0, 10));
        ms += 86_400_000;
      }
      return json({
        daily: {
          time,
          temperature_2m_max: time.map((_, i) => 24.4 + i),
          temperature_2m_min: time.map(() => 15.2),
          weather_code: time.map((_, i) => (i % 3 ? 1 : 61)),
        },
      });
    }
    // The day of a flight: AA 41 is 40 minutes late, and in the air once it's gone.
    if (hostname === "api.adsbdb.com") {
      return json({ response: [{ name: "Fernhill Air", iata: "AA", icao: "AAL" }] });
    }
    if (hostname === "aeroapi.flightaware.com") {
      const key = new Headers(options?.headers).get("x-apikey");
      if (key === "wrong-key") return { ...json({}), status: 401 };
      if (!searchParams.has("start")) return json({ total_calls: 0 });
      const start = Date.parse(searchParams.get("start")!) + 14 * 3_600_000;
      const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
      const leg = { scheduled_out: at(0), estimated_out: at(40), estimated_in: at(200) };
      const mine = { ...leg, origin: { code_iata: "ORD" }, destination: { code_iata: "EWR" } };
      return json({
        flights: [
          { ...leg, origin: { code_iata: "DEN" }, gate_origin: "Z9" },
          { ...mine, terminal_origin: "1", gate_origin: "C18", registration: "N38451" },
        ],
      });
    }
    if (hostname === "routes.googleapis.com") {
      const key = new Headers(options?.headers).get("x-goog-api-key");
      if (key === "wrong-key") {
        const details = [{ reason: "API_KEY_INVALID" }];
        return { ...json({ error: { message: "API key not valid.", details } }), status: 400 };
      }
      const route = { duration: "2856s", staticDuration: "2052s", distanceMeters: 34440 };
      return json({ routes: [{ ...route, description: "I-90 W" }] });
    }
    if (hostname === "places.googleapis.com") {
      const { openNow } = JSON.parse(options?.body ?? "{}") as { openNow?: boolean };
      const thai = {
        displayName: { text: "Lotus Kitchen" },
        primaryTypeDisplayName: { text: "Thai Restaurant" },
        formattedAddress: "12 Elm St, Fernhill",
        location: { latitude: 41.89, longitude: -87.64 },
        rating: 4.6,
        userRatingCount: 1240,
        currentOpeningHours: { openNow: true },
        nationalPhoneNumber: "(555) 010-0142",
        googleMapsUri: "https://maps.google.com/?cid=1",
      };
      const closed = { displayName: { text: "Basil" }, currentOpeningHours: { openNow: false } };
      return json({ places: openNow ? [thai] : [thai, closed] });
    }
    if (hostname === "api.themoviedb.org") {
      if (new Headers(options?.headers).get("authorization") !== "Bearer good-key") {
        return { ...json({ status_message: "Invalid API key" }), status: 401 };
      }
      const found = fakeTmdb(pathname, searchParams.get("query"));
      return found ? json(found) : { ...json({}), status: 404 };
    }
    if (hostname === "api.frankfurter.dev") {
      return json({ date: "2026-12-22", rates: { USD: 1.069 } });
    }
    if (hostname === "site.web.api.espn.com") {
      const bears = { id: "3", displayName: "Chicago Bears", sport: "football", league: "nfl" };
      return json({ items: [{ ...bears, label: "NFL Team" }] });
    }
    if (hostname === "site.api.espn.com") {
      const side = (homeAway: string, displayName: string, score?: string) => ({
        homeAway,
        team: { displayName },
        ...(score ? { score: { displayValue: score }, winner: score === "34" } : {}),
      });
      const [bears, bills, packers] = ["Chicago Bears", "Buffalo Bills", "Green Bay Packers"];
      return json({
        team: { recordSummary: "11-3" },
        events: [
          {
            date: "2026-12-20T01:20Z",
            competitions: [
              {
                status: { type: { state: "post", shortDetail: "Final" } },
                competitors: [side("home", bears!, "28"), side("away", bills!, "34")],
              },
            ],
          },
          {
            date: "2027-01-10T05:00Z",
            competitions: [
              {
                status: { type: { state: "pre", shortDetail: "TBD" } },
                competitors: [side("home", packers!), side("away", bears!)],
              },
            ],
          },
        ],
      });
    }
    if (hostname === "api.adsb.lol") {
      const plane = { lat: 41.2, lon: -86.2, alt_baro: 31000, gs: 440, seen_pos: 1 };
      return json({ ac: [plane], now: Date.now() });
    }
    if (hostname === "nasstatus.faa.gov") {
      const delay =
        '<Delay><ARPT>ORD</ARPT><Reason>WX:Snow</Reason><Arrival_Departure Type="Departure"><Min>16 minutes</Min><Max>30 minutes</Max></Arrival_Departure></Delay>';
      return answer("application/xml", Buffer.from(`<A>${delay}</A>`));
    }
    if (hostname === "securitywaittimes.com") {
      const airport = {
        standard_minutes: 22,
        precheck_minutes: 6,
        measurement: "modelled",
        quietest_hour: "10 p.m. to 11 p.m.",
        updated_at: "2026-12-23 04:22:12",
        url: "https://securitywaittimes.com/airport/ord/",
      };
      return json({ airport });
    }
    if (hostname === "en.wikipedia.org") {
      return json({
        thumbnail: { source: "https://upload.wikimedia.org/thumb/lisbon.jpg/330px-lisbon.jpg" },
        content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Lisbon" } },
      });
    }
    if (hostname === "upload.wikimedia.org") {
      const { makePng } = await import("./fixtures");
      return answer("image/png", await makePng(1280, 640));
    }
    if (hostname === "image.tmdb.org") {
      const { makePng } = await import("./fixtures");
      return answer("image/png", await makePng(342, 513));
    }
    // The maker's support site turns programs away, as some do.
    if (hostname === "support.lumo-coffee.example") {
      return { ...answer("text/html", Buffer.from("Forbidden")), status: 403 };
    }
    if (url !== FAKE_MANUAL_URL) throw new FetchError("Couldn't reach that page.");
    const { makePdf } = await import("./fixtures");
    return {
      url,
      status: 200,
      contentType: "application/pdf",
      body: makePdf(FAKE_MANUAL),
      truncated: false,
    };
  },
  search: async (_config, query, options) => {
    await pause(120);
    if (query.includes("TH100")) {
      const url = "https://support.lumo-coffee.example/th100";
      return [{ url, title: "Lumo TH100 owner's guide", snippet: "" }];
    }
    if (query.includes("EM500")) {
      return [
        { url: FAKE_PAGES[0]!.url, title: "The EM500, reviewed", snippet: "Is it any good?" },
        { url: FAKE_MANUAL_URL, title: "EM500 instruction manual", snippet: "PDF" },
      ];
    }
    return FAKE_PAGES.slice(0, options?.count ?? 8).map(({ url, title, snippet }) => ({
      url,
      title,
      snippet,
      engine: "fake",
    }));
  },
  read: async (url) => {
    await pause(250);
    const page = FAKE_PAGES.find((p) => p.url === url);
    if (!page) throw new FetchError("That page doesn't exist (404).");
    return {
      url: page.url,
      title: page.title,
      siteName: page.siteName,
      content: page.content,
      truncated: false,
      totalChars: page.content.length,
    };
  },
};
