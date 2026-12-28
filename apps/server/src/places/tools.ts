import type { DriveResult, PlacesResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { ownerPlace, zoneNamed } from "../home/owner";
import { services } from "../services";
import { type Destination, driveNow, googleProblem } from "../trips/traffic";
import { driveWords } from "../trips/words";
import { searchPlaces } from "./search";

const NO_KEY = "Add a Google Maps key in Settings, Connections, so Alfred can look places up.";

export const placesFindTool = createTool({
  id: TOOL.placesFind,
  description:
    "Find restaurants, shops and other places near the owner, with ratings, how many people rated them, opening, phone and distance. Also a business's phone number or address.",
  inputSchema: z.object({
    query: z
      .string()
      .min(2)
      .max(200)
      .describe("What to look for. Add a town only when they name one"),
    openNow: z.boolean().optional().describe("true only when they want it open now"),
  }),
  execute: async ({ query, openNow }): Promise<PlacesResult> => {
    const { db } = services();
    const owner = await ownerPlace(db);
    const near = "problem" in owner ? undefined : owner;
    try {
      const found = await searchPlaces(
        db,
        query,
        near && { latitude: near.latitude, longitude: near.longitude },
        openNow,
      );
      if (!found) return { places: [], error: NO_KEY };
      return {
        places: found.map(({ point: _, ...place }) => place),
        ...("problem" in owner ? { note: `These may not be near them. ${owner.problem}` } : {}),
      };
    } catch (error) {
      return { places: [], error: googleProblem(error) };
    }
  },
});

/** Where they want to go: one of Home Assistant's zones, such as Work, or what Google finds. */
export async function destinationOf(to: string): Promise<Destination | { problem: string }> {
  const { db } = services();
  const name = to.trim().replace(/^(my|the) /i, "");
  let whyNot = `There's no zone called ${name}.`;
  const zone = await zoneNamed(db, name).catch(() => {
    whyNot = `Home Assistant can't be reached, and it's what knows where ${name} is.`;
    return undefined;
  });
  if (zone) return { name: zone.name, point: zone };
  // Google would find some place of that name, or take the words for an address.
  if (/^(home|work|office|school|gym)$|['’]s (house|home|place|flat|apartment)$/i.test(name)) {
    return { problem: `${whyNot} Ask them for the address.` };
  }
  const owner = await ownerPlace(db);
  const near = "problem" in owner ? undefined : owner;
  // Without Google's Places turned on, its directions can still take an address as it's written.
  const found = await searchPlaces(
    db,
    to,
    near && { latitude: near.latitude, longitude: near.longitude },
  ).catch(() => undefined);
  const [place] = found ?? [];
  if (!place?.point) return { name: to, address: to };
  return { name: place.name, point: place.point, address: place.address };
}

export const placesDriveTool = createTool({
  id: TOOL.placesDrive,
  description:
    "How long the drive takes right now, with traffic, from where the owner is to work, home, a place or an address. Also when they want an Uber, a Lyft or a cab there.",
  inputSchema: z.object({
    to: z.string().min(2).max(200).describe("Such as work, home, a place's name or an address"),
  }),
  execute: async ({ to }): Promise<DriveResult> => {
    const target = await destinationOf(to);
    if ("problem" in target) return { error: target.problem };
    const drive = await driveNow(services().db, target);
    const answer = driveWords(drive);
    const cabs =
      "You can't book a cab: say so. Buttons under this open Uber or Lyft, where they book.";
    return {
      drive,
      address: target.address,
      cabs,
      ...(answer ? { answer } : { error: drive.note }),
    };
  },
});

registerToolset({
  id: "places",
  summary:
    "places near the owner and driving: restaurants, shops, what's open now, a business's phone number or address, how long the drive to work, home or anywhere takes with traffic, and getting an Uber, a Lyft or a cab",
  describe: () =>
    "places_*: these already know where the owner is, so don't ask. When you suggest places, give each one's rating with how many reviews it has, and how far it is. places_drive answers how long a drive takes: say which address it's for. You can't book a cab or a table; the answer has buttons that open Uber and Lyft.",
  tools: () => ({ [TOOL.placesFind]: placesFindTool, [TOOL.placesDrive]: placesDriveTool }),
});
