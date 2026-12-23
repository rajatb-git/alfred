import type { TripDrive } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { callHome, getHome } from "../home/connection";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { milesBetween } from "./airports";
import { LiveError, live } from "./live";

const ROUTES = "https://routes.googleapis.com/directions/v2:computeRoutes";
/** Google counts each look, so an answer is kept for three minutes. */
const TRAFFIC_SECONDS = 180;
/** Farther than this isn't a drive, it's another trip. */
const MAX_DRIVE_MILES = 400;
const METERS_IN_MILE = 1609.34;
/** The owner's name among Home Assistant's people. */
export const OWNER = "Rajat Bansal";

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
  from: Point,
  to: Destination,
  keep: number,
): Promise<Route | undefined> {
  const body = {
    origin: { location: { latLng: from } },
    destination: to.point ? { location: { latLng: to.point } } : { address: to.address },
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
function problemOf(error: unknown): string {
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
    return problemOf(error);
  }
  await setSetting(db, SETTING.googleMaps, { key: seal(key) });
  return undefined;
}

type Person = {
  entity_id: string;
  state: string;
  attributes: { friendly_name?: string; latitude?: number; longitude?: number };
};

/** The drive from where Home Assistant says the owner is, with the traffic right now. */
export async function driveNow(db: Db, to: Destination): Promise<TripDrive> {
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

  const home = await getHome(db);
  if (!home) {
    const note = "Connect Home Assistant, so Alfred knows where you set off from.";
    return { ...drive, note, inSettings: true };
  }
  let owner: Person | undefined;
  try {
    const states = (await (await callHome(home, "/api/states")).json()) as Person[];
    owner = states.find(
      ({ entity_id, attributes }) =>
        entity_id.startsWith("person.") &&
        attributes.friendly_name?.trim().toLowerCase() === OWNER.toLowerCase(),
    );
  } catch (error) {
    return { ...drive, note: `Alfred can't tell where you are. ${(error as Error).message}` };
  }
  if (!owner) {
    return { ...drive, note: `Home Assistant has nobody called ${OWNER}. Check your name there.` };
  }
  const { latitude, longitude } = owner.attributes;
  if (latitude === undefined || longitude === undefined) {
    return {
      ...drive,
      note: "Home Assistant doesn't know where you are. Turn on location in its app on your phone.",
    };
  }
  const from = { latitude, longitude };
  // The state is the zone they're in, such as home or Work.
  if (!/^(not_home|unknown|unavailable)$/.test(owner.state)) drive.from = owner.state;
  if (to.point && milesBetween(from, to.point) > MAX_DRIVE_MILES) {
    const miles = Math.round(milesBetween(from, to.point));
    return { ...drive, note: `${to.name} is ${miles} miles from ${drive.from}.` };
  }

  const saved = await getSetting<{ key: string }>(db, SETTING.googleMaps);
  if (!saved) {
    return { ...drive, note: "Add a Google Maps key to see the traffic.", inSettings: true };
  }
  try {
    const route = await routeNow(unseal(saved.key), from, to, TRAFFIC_SECONDS);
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
    return { ...drive, note: problemOf(error) };
  }
}
