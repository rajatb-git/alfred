import type { TripDrive } from "./trips";

export type PlaceFound = {
  name: string;
  kind?: string;
  address?: string;
  rating?: number;
  reviews?: number;
  openNow?: boolean;
  phone?: string;
  miles?: number;
  /** Its page on Google Maps. */
  url?: string;
};
export type PlacesResult = { places: PlaceFound[]; note?: string; error?: string };

export type DriveResult = {
  drive?: TripDrive;
  /** The address that was found, to say which one it is. */
  address?: string;
  /** What the model must say about booking a cab. */
  cabs?: string;
  answer?: string;
  error?: string;
};

export type Contact = {
  name: string;
  emails?: string[];
  phones?: string[];
  addresses?: string[];
  birthday?: string;
  work?: string;
  account: string;
};
export type ContactsResult = {
  contacts: Contact[];
  note?: string;
  errors?: { account: string; error: string }[];
  error?: string;
};

/** What a sum, a conversion or the time somewhere came to. */
export type SumResult = { answer?: string; error?: string };

export type SportsResult = {
  /** The team with its record, or the league and the day. */
  title?: string;
  games?: string[];
  note?: string;
  error?: string;
};
