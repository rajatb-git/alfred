import type { TripDrive, TripRecord, TripToday } from "@alfred/shared";
import { skyWord } from "../weather/forecast";

/** How long the drive takes, when it's known. */
export function driveWords({ from, to, minutes, clearMinutes, miles, road }: TripDrive) {
  if (minutes === undefined) return undefined;
  const clear = clearMinutes ? ` (${clearMinutes} with no traffic)` : "";
  return `The drive from ${from} to ${to} takes ${minutes} minutes now${clear}, ${miles} miles${road ? ` by ${road}` : ""}.`;
}

/** The day in sentences: small models mix up bare times, and get time zones wrong. */
export function inWords(today: TripToday, trip: TripRecord, zone: string): string[] {
  const at = (iso: string, timeZone = zone) =>
    new Date(iso).toLocaleString("en-US", {
      timeZone,
      weekday: "long",
      hour: "numeric",
      minute: "2-digit",
    });
  const titleOf = (id: string) => trip.bookings.find((b) => b.id === id)?.title ?? "";
  const { next, drive, airport } = today;
  const nextZone = today.flights.find((f) => f.bookingId === next?.bookingId)?.origin?.timezone;
  const words: string[] = [...(today.warnings ?? [])];

  if (!next) words.push("Nothing more to get to that day.");
  else if (today.connection !== undefined) {
    if (today.connection > 0) {
      words.push(`${today.connection} minutes to change planes to ${titleOf(next.bookingId)}.`);
    }
  } else if (today.isThere) {
    words.push(
      `They're at the airport for ${titleOf(next.bookingId)}, at ${at(next.at, nextZone)}.`,
    );
  } else {
    if (today.leaveBy) words.push(`Leave by ${at(today.leaveBy, nextZone)}.`);
    const early = today.leadMinutes ? `, ${today.leadMinutes} minutes before it leaves` : "";
    words.push(
      today.beThereBy
        ? `Be there for ${titleOf(next.bookingId)} by ${at(today.beThereBy, nextZone)}${early}.`
        : `Check in at ${titleOf(next.bookingId)} from ${at(next.at, nextZone)}.`,
    );
  }
  const driving = drive && driveWords(drive);
  if (driving) words.push(driving);
  else if (drive?.note) words.push(`The drive time isn't known. ${drive.note}`);

  for (const flight of today.flights) {
    const { number, origin, destination, status, plane, weather } = flight;
    const name = number ?? titleOf(flight.bookingId);
    if (status) {
      const { state, scheduledOut, leaves, arrives } = status;
      const late = Math.round((Date.parse(leaves ?? "") - Date.parse(scheduledOut ?? "")) / 60_000);
      words.push(
        `${name} is ${state === "delayed" ? `${late} minutes late` : state.replace("-", " ")}.`,
      );
      if (leaves) {
        const due = state === "delayed" ? `, not ${at(scheduledOut!, origin?.timezone)}` : "";
        words.push(`It leaves ${origin?.city} at ${at(leaves, origin?.timezone)}${due}.`);
      }
      words.push(
        `Its gate is ${status.gate ?? "not known yet"}, terminal ${status.terminal ?? "not known yet"}.`,
      );
      if (arrives) {
        words.push(`It lands in ${destination?.city} at ${at(arrives, destination?.timezone)}.`);
      }
      if (status.arrivalGate) words.push(`It arrives at gate ${status.arrivalGate}.`);
      if (status.bagBelt) words.push(`Bags come on belt ${status.bagBelt}.`);
    } else {
      const leaves = flight.leavesAt ? ` leaves at ${at(flight.leavesAt, origin?.timezone)}` : "";
      const why = flight.statusNote ?? "There's no FlightAware key in Settings, Connections.";
      words.push(`${name}${leaves}, by the booking. Whether it's on time isn't known: ${why}`);
    }
    for (const [there, airport] of [
      [weather?.from, origin],
      [weather?.to, destination],
    ] as const) {
      if (!there || !airport) continue;
      const { temperature, code, hazards, alerts } = there;
      const facts = [
        temperature !== undefined && `${Math.round((temperature * 9) / 5 + 32)}°F`,
        code !== undefined && skyWord(code),
        ...hazards.map((hazard) => hazard.toLowerCase()),
        ...alerts.map(({ event, until }) => `${event}${until ? ` until ${until}` : ""}`),
      ].filter(Boolean);
      const when = airport === origin ? "when it leaves" : "when it lands";
      if (facts.length) words.push(`Weather in ${airport.city} ${when}: ${facts.join(", ")}.`);
    }
    if (plane) {
      const from = plane.inbound ? `${origin?.city}, still bringing others` : destination?.city;
      words.push(`The plane is in the air, ${plane.milesToGo} miles from ${from}.`);
    }
  }

  if (airport) {
    const { security, delays } = airport;
    const { code } = airport.airport;
    if (security) {
      const how = security.measured ? "measured by the airport" : "an estimate for this hour";
      const pre = security.precheckMinutes;
      const precheck = pre === undefined ? "" : `, ${pre} minutes with PreCheck`;
      words.push(`Security lines at ${code}: ${security.minutes} minutes${precheck} (${how}).`);
    } else words.push(`Nobody shares the security lines at ${code}.`);
    if (delays.length) words.push(`Other flights at ${code}: ${delays.join(". ")}.`);
  }
  return words;
}
