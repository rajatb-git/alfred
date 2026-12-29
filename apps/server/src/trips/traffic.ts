import type { TripDrive } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { ownerPlace } from "../home/owner";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { milesBetween } from "./airports";
import { LiveError, live } from "./live";

const ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes";
/** Google counts each look, so an answer is kept for three minutes. */
const TRAFFIC_SECONDS = 180;
/** Farther than this isn't a drive, it's another trip. */
const MAX_DRIVE_MILES = 400;
const METERS_IN_MILE = 1609.34;
const THERE_MILES = 2;

type Point = { latitude: number; longitude: number };
/** Where to drive to: what to call it, and its place or address. */
export type Destination = { name: string; point?: Point; address?: string };

type Route = {
  duration?: string;
  staticDuration?: string;
  distanceMeters?: number;
  description?: string;
};

/** Google's best way by car with the traffic right now. */
async function routeNow(
  key: string,
  from: Point | string,
  to: Destination,
  keep: number,
): Promise<Route | undefined> {
  // Google refuses anything besides these two, and an airport comes with more.
  const at = ({ latitude, longitude }: Point) => ({
    location: { latLng: { latitude, longitude } },
  });
  const body = {
    origin: typeof from === "string" ? { address: from } : at(from),
    destination: to.point ? at(to.point) : { address: to.address },
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_AWARE",
  };
  const headers = {
    "content-type": "application/json",
    "x-goog-api-key": key,
    "x-goog-fieldmask":
      "routes.duration,routes.staticDuration,routes.distanceMeters,routes.description",
  };
  const said = JSON.parse(await live(ROUTES, keep, headers, JSON.stringify(body)));
  return said.routes?.[0];
}

/** What went wrong, with Google's own words when it gave any: they say what to turn on. */
export function googleProblem(error: unknown): string {
  if (!(error instanceof LiveError)) return "Alfred couldn't reach Google Maps. Try again.";
  if (error.said.includes("API_KEY_INVALID")) {
    return "Google turned the key down. Copy it again from your Google Cloud project.";
  }
  const message = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(error.said)?.[1];
  return `Google Maps said: ${message ?? error.message}`;
}

/** Saves the Google Maps key once it works. Gives back what's wrong with it, if anything. */
export async function saveMapsKey(db: Db, key: string): Promise<string | undefined> {
  try {
    // Any short drive will do.
    const point = { latitude: 41.9786, longitude: -87.9048 };
    await routeNow(key, { latitude: 41.8786, longitude: -87.6403 }, { name: "", point }, 0);
  } catch (error) {
    return googleProblem(error);
  }
  await setSetting(db, SETTING.googleMaps, { key: seal(key) });
  return undefined;
}

/**
 * The drive with the traffic right now, from where Home Assistant says the owner is, or from where
 * they'll be: a place, or somewhere that isn't known yet.
 */
export async function driveNow(
  db: Db,
  to: Destination,
  later?: { name: string; address: string } | "not known yet",
): Promise<TripDrive> {
  const params = new URLSearchParams({
    api: "1",
    // Google Maps starts from where the phone is.
    destination: to.point ? `${to.point.latitude},${to.point.longitude}` : to.address!,
    travelmode: "driving",
  });
  const drive: TripDrive = {
    from: "where you are",
    to: to.name,
    navigateUrl: `https://www.google.com/maps/dir/?${params}`,
  };
  if (to.point) {
    const [latitude, longitude] = [String(to.point.latitude), String(to.point.longitude)];
    const uber = new URLSearchParams({
      action: "setPickup",
      pickup: "my_location",
      "dropoff[latitude]": latitude,
      "dropoff[longitude]": longitude,
      "dropoff[nickname]": to.name,
    });
    const lyft = new URLSearchParams({
      id: "lyft",
      "destination[latitude]": latitude,
      "destination[longitude]": longitude,
    });
    drive.rides = {
      uber: `https://m.uber.com/ul/?${uber}`,
      lyft: `https://lyft.com/ride?${lyft}`,
    };
  }

  if (later === "not known yet") {
    return {
      ...drive,
      note: "You'll have traveled by then, so the drive shows once you're there.",
    };
  }
  const from = later ?? (await ownerPlace(db));
  if ("problem" in from) return { ...drive, note: from.problem, inSettings: from.inSettings };
  drive.from = from.name;
  // An airport is big, and where it's said to be is its middle. Some live right beside one.
  const isHome = from.name === "home";
  if (!isHome && to.point && "latitude" in from && milesBetween(from, to.point) < THERE_MILES) {
    return { ...drive, isThere: true };
  }
  if (to.point && "latitude" in from && milesBetween(from, to.point) > MAX_DRIVE_MILES) {
    const miles = Math.round(milesBetween(from, to.point));
    return { ...drive, note: `${to.name} is ${miles} miles from ${drive.from}.` };
  }

  const saved = await getSetting<{ key: string }>(db, SETTING.googleMaps);
  if (!saved) {
    return { ...drive, note: "Add a Google Maps key to see the traffic.", inSettings: true };
  }
  try {
    const start = "address" in from ? from.address : from;
    const route = await routeNow(unseal(saved.key), start, to, TRAFFIC_SECONDS);
    if (!route?.duration) return { ...drive, note: "Google Maps found no way there by car." };
    const minutes = (seconds: string) => Math.round(Number.parseFloat(seconds) / 60);
    return {
      ...drive,
      minutes: minutes(route.duration),
      clearMinutes: route.staticDuration ? minutes(route.staticDuration) : undefined,
      miles: Math.round((route.distanceMeters ?? 0) / METERS_IN_MILE),
      road: route.description || undefined,
    };
  } catch (error) {
    return { ...drive, note: googleProblem(error) };
  }
}
