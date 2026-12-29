export type WeatherAlert = {
  /** Such as "Winter Storm Warning". */
  event: string;
  /** Such as "Wednesday 8:00 PM", on the clock there. */
  until?: string;
  /** When it starts and ends, as instants. */
  from?: string;
  to?: string;
  /** What the weather service says to do. */
  advice?: string;
};

/** What Alfred found for a question about the weather. */
export type WeatherResult = {
  place?: string;
  /** Alerts come first, as they matter most. */
  alerts?: WeatherAlert[];
  /** Whether there were none, or they aren't known there. */
  alertsNote?: string;
  now?: string;
  hours?: string[];
  days?: { date: string; code: number; high: number; low: number; words: string }[];
  /** What an airport's own forecast warns of. */
  airport?: string[];
  error?: string;
};

/** The weather at an airport around the time a flight is there. Degrees are Celsius. */
export type AirportWeather = {
  temperature?: number;
  code?: number;
  /** What could hold flights up, such as "Low clouds" or "Snow possible". */
  hazards: string[];
  alerts: WeatherAlert[];
};
