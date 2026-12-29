import type { AirportWeather } from "./weather";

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
  /** Its event in Google Calendar, to open; false once Alfred looked and there was none. */
  calendar?: string | false;
  /** How long before it leaves the owner wants to be there, when it isn't the usual. */
  leadMinutes?: number;
  documents?: TripDocument[];
  /** What the owner was last notified of about this flight, for telling what's new. */
  told?: { of: string; leaves: string; gate?: string; over: boolean };
};

/** A boarding pass, a receipt for a bag, or anything else to have at hand for a booking. */
export type TripDocument = {
  id: string;
  kind: "pass" | "bag" | "other";
  title: string;
  /** Such as "Seat 12A, Group 2". */
  details?: string;
  /** What to show, page by page, as uploads. */
  images: string[];
  /** The file itself, when it isn't a picture. */
  fileId?: string;
  /** The email it came from. */
  account?: string;
  threadId?: string;
};

/** Something about a trip that Alfred isn't sure of, for the owner to settle. */
export type TripQuestion = {
  id: string;
  text: string;
  /** The answers to pick from. Empty when it asks for a time or a day instead. */
  options: string[];
  input?: "time" | "date";
  /** The booking it's about, if it's one. */
  bookingId?: string;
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
  questions?: TripQuestion[];
  /** What Alfred is doing to the page right now. */
  building?: string;
  buildError?: string;
};

export type TripsState = {
  /** Whether booking emails and the calendar are read for trips. */
  enabled: boolean;
  checkedAt: string | null;
  error: string | null;
  trips: TripRecord[];
  /** Questions that aren't about any of the trips yet. */
  questions: TripQuestion[];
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
  /** What the model has to ask about, in words. */
  notCertain?: string;
  trips: (Omit<TripRecord, "page"> & { hasPage: boolean })[];
  /** Questions that aren't about any of the trips yet. */
  questions?: TripQuestion[];
  note?: string;
};

export type TripAirport = {
  code: string;
  name: string;
  city: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone: string;
  /** The code pilots and forecasts use, such as KORD. */
  icao?: string;
};

/** A flight on the day, with what's known of it right now. Times are exact instants. */
export type TripFlight = {
  bookingId: string;
  /** "UA 1892", when the booking has one. */
  number?: string;
  airline?: string;
  origin?: TripAirport;
  destination?: TripAirport;
  /** From the booking, on the clocks of its airports. */
  leavesAt?: string;
  arrivesAt?: string;
  status?: {
    state: "on-time" | "delayed" | "cancelled" | "diverted" | "taxiing" | "flying" | "landed";
    scheduledOut?: string;
    leaves?: string;
    scheduledIn?: string;
    arrives?: string;
    terminal?: string;
    gate?: string;
    arrivalTerminal?: string;
    arrivalGate?: string;
    bagBelt?: string;
    checkedAt: string;
  };
  /** Why there's no status, or no newer one. */
  statusNote?: string;
  /** FlightAware doesn't answer, and the status is what it last said. */
  isOld?: boolean;
  plane?: {
    /** Still bringing other people to where this flight starts. */
    inbound: boolean;
    milesToGo: number;
    percent?: number;
    altitudeFeet?: number;
    speedMph?: number;
    seenAt: string;
  };
  trackUrl?: string;
  checkInUrl?: string;
  /** Where the airline shows the booking, to change seats or add bags. */
  manageUrl?: string;
  /** The weather when it leaves and when it lands. */
  weather?: { from?: AirportWeather; to?: AirportWeather };
};

export type TripDrive = {
  to: string;
  from: string;
  minutes?: number;
  /** With no traffic at all. */
  clearMinutes?: number;
  miles?: number;
  road?: string;
  navigateUrl: string;
  /** Open the Uber or Lyft app with the trip filled in. */
  rides?: { uber: string; lyft: string };
  /** They're there, or as good as. */
  isThere?: boolean;
  /** Why there's no time, and whether Settings is where to put it right. */
  note?: string;
  inSettings?: boolean;
};

/** How an airport is doing. */
export type TripAirportNow = {
  airport: TripAirport;
  /** Delays the FAA has announced, in words. */
  delays: string[];
  /** Whether delays are known for this airport at all. */
  hasDelays: boolean;
  security?: {
    minutes: number;
    precheckMinutes?: number;
    /** Measured by the airport, rather than an estimate for this hour. */
    measured: boolean;
    quietest?: string;
    updatedAt: string;
    url: string;
  };
  mapUrl: string;
};

/** What a day of a trip needs right now. */
export type TripToday = {
  day: string;
  /** The phone may show a kept copy without signal, and says how old it is. */
  checkedAt: string;
  /** The booking to get to next, and when it starts. */
  next?: { bookingId: string; at: string };
  flights: TripFlight[];
  /** Minutes to change planes, or left of them once the first one has landed. */
  connection?: number;
  /** They're at the airport already, so there's nowhere to drive. */
  isThere?: boolean;
  /** What stands in the way: a flight that's cancelled, or a change of planes that can't be made. */
  warnings?: string[];
  drive?: TripDrive;
  airport?: TripAirportNow;
  beThereBy?: string;
  leadMinutes?: number;
  leaveBy?: string;
  /** Whether a FlightAware key is saved. */
  hasFlightStatus: boolean;
};
