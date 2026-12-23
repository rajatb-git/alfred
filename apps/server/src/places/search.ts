import type { PlaceFound } from "@alfred/shared";
import { unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { getSetting, SETTING } from "../settings/store";
import { milesBetween } from "../trips/airports";
import { live } from "../trips/live";

const SEARCH = "https://places.googleapis.com/v1/places:searchText";
/** Google's bias circle can't be larger than this. */
const NEAR_METERS = 20_000;

type Point = { latitude: number; longitude: number };
type GooglePlace = {
  displayName?: { text: string };
  primaryTypeDisplayName?: { text: string };
  formattedAddress?: string;
  location?: Point;
  rating?: number;
  userRatingCount?: number;
  currentOpeningHours?: { openNow?: boolean };
  nationalPhoneNumber?: string;
  googleMapsUri?: string;
};

/** Places Google finds for some words, the ones near a point first. Undefined without a key. */
export async function searchPlaces(
  db: Db,
  query: string,
  near: Point | undefined,
  openNow = false,
): Promise<(PlaceFound & { point?: Point })[] | undefined> {
  const saved = await getSetting<{ key: string }>(db, SETTING.googleMaps);
  if (!saved) return undefined;
  const body = {
    textQuery: query,
    pageSize: 8,
    ...(openNow ? { openNow } : {}),
    ...(near ? { locationBias: { circle: { center: near, radius: NEAR_METERS } } } : {}),
  };
  const fields = [
    "displayName",
    "primaryTypeDisplayName",
    "formattedAddress",
    "location",
    "rating",
    "userRatingCount",
    "currentOpeningHours.openNow",
    "nationalPhoneNumber",
    "googleMapsUri",
  ];
  const headers = {
    "content-type": "application/json",
    "x-goog-api-key": unseal(saved.key),
    "x-goog-fieldmask": fields.map((field) => `places.${field}`).join(","),
  };
  const said = JSON.parse(await live(SEARCH, 600, headers, JSON.stringify(body)));
  return ((said.places ?? []) as GooglePlace[]).map((place) => ({
    name: place.displayName?.text ?? place.formattedAddress ?? "No name",
    kind: place.primaryTypeDisplayName?.text,
    address: place.formattedAddress,
    rating: place.rating,
    reviews: place.userRatingCount,
    openNow: place.currentOpeningHours?.openNow,
    phone: place.nationalPhoneNumber,
    miles:
      near && place.location ? Math.round(milesBetween(near, place.location) * 10) / 10 : undefined,
    url: place.googleMapsUri,
    point: place.location,
  }));
}
