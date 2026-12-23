import type { Db } from "../db/client";
import { callHome, getHome } from "./connection";

/** The owner's name among Home Assistant's people. */
export const OWNER = "Rajat Bansal";

type Person = {
  entity_id: string;
  state: string;
  attributes: { friendly_name?: string; latitude?: number; longitude?: number };
};

export type OwnerPlace =
  | { name: string; latitude: number; longitude: number }
  /** Why it isn't known, and whether Settings is where to put it right. */
  | { problem: string; inSettings?: boolean };

/** Where Home Assistant says the owner is, from their phone. */
export async function ownerPlace(db: Db): Promise<OwnerPlace> {
  const home = await getHome(db);
  if (!home) {
    return { problem: "Connect Home Assistant, so Alfred knows where you are.", inSettings: true };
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
    return { problem: `Alfred can't tell where you are. ${(error as Error).message}` };
  }
  if (!owner) {
    return { problem: `Home Assistant has nobody called ${OWNER}. Check your name there.` };
  }
  const { latitude, longitude } = owner.attributes;
  if (latitude === undefined || longitude === undefined) {
    return {
      problem:
        "Home Assistant doesn't know where you are. Turn on location in its app on your phone.",
    };
  }
  // The state is the zone they're in, such as home or Work.
  const isInZone = !/^(not_home|unknown|unavailable)$/.test(owner.state);
  return { name: isInZone ? owner.state : "where you are", latitude, longitude };
}

/** One of Home Assistant's zones by its name, such as "work". */
export async function zoneNamed(
  db: Db,
  name: string,
): Promise<{ name: string; latitude: number; longitude: number } | undefined> {
  const home = await getHome(db);
  if (!home) return undefined;
  const states = (await (await callHome(home, "/api/states")).json()) as Person[];
  const zone = states.find(
    ({ entity_id, attributes }) =>
      entity_id === `zone.${name.toLowerCase().replace(/\s+/g, "_")}` ||
      (entity_id.startsWith("zone.") &&
        attributes.friendly_name?.toLowerCase() === name.toLowerCase()),
  );
  const { friendly_name = name, latitude, longitude } = zone?.attributes ?? {};
  if (latitude === undefined || longitude === undefined) return undefined;
  // Home's zone carries the name of the whole house.
  return { name: zone?.entity_id === "zone.home" ? "home" : friendly_name, latitude, longitude };
}
