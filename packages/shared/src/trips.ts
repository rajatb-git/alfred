export type BookingKind =
  "flight" | "train" | "bus" | "boat" | "car" | "stay" | "food" | "activity";

/** Something booked for a trip. Times are the clock where it happens, as its ticket says. */
export type TripBooking = {
  id: string;
  kind: BookingKind;
  /** "TP 202", "Hotel Avenida" or "Dinner at Ramiro". */
  title: string;
  /** As 2027-06-02T14:05, or 2027-06-02 when there's no time. */
  start: string;
  end?: string;
  from?: string;
  to?: string;
  /** An address, or the name of a place a map would find. */
  place?: string;
  /** The city it's in, which names a trip made from emails. */
  city?: string;
  confirmation?: string;
  details?: string;
  /** The email it came from, to open in Gmail. */
  account?: string;
  threadId?: string;
};

export type TripItem = {
  id: string;
  title: string;
  text?: string;
  url?: string;
  /** For a plan: the day it's for, as 2027-06-02. */
  day?: string;
  /** For a checklist. */
  done?: boolean;
  /** The owner added it, so building the page again leaves it. */
  own?: boolean;
};

/**
 * A part of a trip's page. places are shown as cards with a map link, facts as short notes, a
 * checklist can be ticked, and a plan's items show under their days.
 */
export type TripSection = {
  id: string;
  title: string;
  kind: "text" | "places" | "facts" | "checklist" | "plan";
  /** Markdown, for text. */
  text?: string;
  items?: TripItem[];
  /** Made by building the page, which replaces it when the page is built again. */
  built?: boolean;
};

export type TripWeather = {
  /** From last year's same days, as the trip is too far off for a forecast. */
  usual: boolean;
  checkedAt: string;
  days: { day: string; high: number; low: number; rain?: number; code: number }[];
};

export type TripPage = {
  intro?: string;
  photo?: { uploadId: string; credit: string; of: string };
  weather?: TripWeather;
  sections: TripSection[];
  /** What the owner asked of the page, kept for the next time it's built. */
  wishes?: string;
  builtAt?: string;
};

export type TripRecord = {
  id: string;
  title: string;
  destination: string;
  /** Both as 2027-06-02. */
  startsOn: string;
  endsOn: string;
  bookings: TripBooking[];
  page: TripPage;
  /** What Alfred is doing to the page right now. */
  building?: string;
  buildError?: string;
};

export type TripsState = {
  /** Whether booking emails are read for trips. */
  enabled: boolean;
  checkedAt: string | null;
  error: string | null;
  trips: TripRecord[];
};

/** What the trip tools answer with; `trip` is enough for a card to link to its page. */
export type TripResult = {
  trip?: Pick<TripRecord, "id" | "title" | "destination" | "startsOn" | "endsOn">;
  booking?: TripBooking;
  note?: string;
  error?: string;
};

export type TripsListResult = {
  today: string;
  trips: (Omit<TripRecord, "page"> & { hasPage: boolean })[];
};
