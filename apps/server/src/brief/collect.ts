import type { BriefSection, TasksResult, WeatherResult } from "@alfred/shared";
import { listBills } from "../bills/store";
import type { Db } from "../db/client";
import { listAccounts } from "../google/accounts";
import { listEvents } from "../google/calendar/tools";
import { watchState } from "../google/gmail/watch";
import { tasksListTool } from "../google/tasks/tools";
import { getHome } from "../home/connection";
import { addDays, isoDate, localParts, parseIsoDate, parseWhen } from "../lib/zoned-time";
import { listManuals } from "../manuals/store";
import { readAccounts } from "../money/accounts";
import { listPackages } from "../packages/store";
import { listReminders } from "../reminders/store";
import { listWaiting } from "../replies/check";
import { listReturns } from "../returns/store";
import { SETTING } from "../settings/store";
import { listShows } from "../shows/store";
import { daysOf, dollars, listBanks, reportOf } from "../spending/store";
import { listAlerts } from "../spending/watch";
import { listPapers } from "../tax/store";
import { dayOf, listTrips } from "../trips/store";
import { weatherTool } from "../weather/tools";
import { birthdaysSoon } from "./birthdays";
import { watchFlights } from "./flights";

type Line = BriefSection["lines"][number];

/** Nothing on the page is worth waiting longer for. */
const PATIENCE_MS = 15_000;
const SOON_DAYS = 3;
/**
 * Not everything that's done sends an email. So what was due stays this long, and then it's over as
 * far as the day goes, unless an email says that it went wrong. Its own page has it for longer.
 */
const LATE_DAYS = 2;
const MOST_LINES = 12;

/** "9:40 AM" for a wall-clock time such as 2027-06-02T09:40. */
const clock = (local: string) =>
  new Date(`${local.slice(0, 16)}Z`).toLocaleTimeString("en-US", {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  });

/** Everything about the owner's day, a part from each service, and what couldn't be looked at. */
export async function collect(
  db: Db,
  timezone: string,
): Promise<{ day: string; sections: BriefSection[]; problems: string[] }> {
  const now = localParts(Date.now(), timezone);
  const day = isoDate(now);
  const inDays = (days: number) => isoDate(addDays(parseIsoDate(day)!, days));
  const soon = inDays(SOON_DAYS);
  const timeOf = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-US", {
      timeZone: timezone,
      hour: "numeric",
      minute: "2-digit",
    });
  const isOn = async (key: string) => (await watchState(db, key)).enabled;
  const hasGoogle = (await listAccounts(db)).length > 0;

  const problems: string[] = [];
  /** What one account didn't give, when the others did. */
  const notAll = (title: string, errors: { account: string; error: string }[] = []) => {
    for (const { account, error } of errors) {
      problems.push(`${title} couldn't be looked at for ${account}. ${error}`);
    }
  };

  const parts: Record<string, () => Promise<Line[]>> = {
    Weather: async () => {
      if (!(await getHome(db))) return [];
      const result = (await weatherTool.execute!({}, {} as never)) as WeatherResult;
      if (result.error) throw new Error(result.error);
      const alerts = (result.alerts ?? []).map(({ event, until }) => ({
        text: `${event}${until ? ` until ${until}` : ""}`,
        isUrgent: true,
      }));
      const today = result.days?.find(({ date }) => date === day);
      return [...alerts, ...(today ? [{ text: today.words.replace(/^[^:]*: /, "") }] : [])];
    },

    Calendar: async () => {
      if (!hasGoogle) return [];
      const { events, errors } = await listEvents(
        { timeMin: day, timeMax: day },
        { timeZone: timezone, now: Date.now() },
      );
      notAll("Calendar", errors);
      return events
        .filter((event) => event.myResponse !== "declined")
        .map((event) => ({
          text: `${event.allDay ? "All day" : timeOf(event.startIso)}: ${event.title}${event.location ? `, at ${event.location}` : ""}`,
          url: event.htmlLink,
          ...(event.allDay ? {} : { at: event.startIso }),
        }));
    },

    Travel: async () => {
      // A flight as it is now, rather than as it was booked.
      const flights = (await watchFlights(db, timezone))
        .filter((flight) => flight.day <= inDays(1))
        .map(({ item: { id, title, when = "", says, reasons, url, level }, leaves, day: on }) => ({
          text: [
            `${title}, ${when.charAt(0).toLowerCase()}${when.slice(1)}`,
            // When to leave comes first.
            says?.replace(/\.$/, ""),
            reasons[0],
          ]
            .filter(Boolean)
            .join(". "),
          url,
          booking: id,
          isUrgent: level === "bad",
          ...(on === day && { at: new Date(leaves).toISOString() }),
        }));
      const others = (await listTrips(db)).flatMap((trip) =>
        trip.bookings.flatMap((booking) => {
          if (booking.kind === "flight" || dayOf(booking.start) !== day) return [];
          const isStay = booking.kind === "stay";
          const time = booking.start.includes("T") && clock(booking.start);
          // Nobody has to be at a hotel by the minute, so it's never what's about to start.
          const starts = !isStay && time && parseWhen(booking.start, timezone).ms;
          return [
            {
              text: isStay
                ? `Check in at ${booking.title}${time ? ` from ${time}` : ""}`
                : `${booking.title}${time ? ` at ${time}` : ""}`,
              url: `/trips/${trip.id}/today`,
              booking: booking.id,
              ...(starts && { at: new Date(starts).toISOString() }),
            },
          ];
        }),
      );
      return [...flights, ...others];
    },

    Birthdays: async () =>
      hasGoogle ? (await birthdaysSoon(day)).map(({ says }) => ({ text: says })) : [],

    "To do": async () => {
      const reminders = (await listReminders(db))
        // One that couldn't be sent yesterday is still to do.
        .filter(({ nextAt }) => isoDate(localParts(Date.parse(nextAt), timezone)) <= day)
        .map(({ text, nextAt }) => ({ text: `${timeOf(nextAt)}: ${text}`, at: nextAt }));
      const upkeep = (await listManuals(db)).flatMap(({ product, upkeep: tasks }) =>
        tasks
          .filter(({ due }) => due <= day)
          .map(({ task }) => ({ text: `${product}: ${task}`, url: "/settings/manuals" })),
      );
      if (!hasGoogle) return [...reminders, ...upkeep];
      const result = (await tasksListTool.execute!({}, {} as never)) as TasksResult;
      notAll("To do", result.error ? [{ account: "Google", error: result.error }] : result.errors);
      const tasks = result.tasks
        .filter(({ due, done }) => due && due <= day && !done)
        .map(({ title, due, link }) => ({
          text: due! < day ? `${title}, overdue` : title,
          url: link,
          isUrgent: due! < day,
        }));
      return [...reminders, ...tasks, ...upkeep];
    },

    Bills: async () => {
      if (!(await isOn(SETTING.bills))) return [];
      return (await listBills(db, day))
        .filter(
          // One that pays itself needs nobody.
          ({ status, trial, due, autopay }) =>
            status === "failed" ||
            (due &&
              due <= soon &&
              ((status === "due" && !autopay && due >= inDays(-LATE_DAYS)) ||
                (trial && due >= day))),
        )
        .map(({ payee, says, status }) => ({
          text: `${payee}: ${says}`,
          url: "/settings/bills",
          isUrgent: status === "failed",
        }));
    },

    Packages: async () => {
      if (!(await isOn(SETTING.packages))) return [];
      return (await listPackages(db))
        .filter(
          ({ status, expected, updatedAt }) =>
            (status === "out_for_delivery" &&
              isoDate(localParts(Date.parse(updatedAt), timezone)) === day) ||
            (status !== "delivered" && expected === day),
        )
        .map(({ sender, items }) => ({
          text: `Arriving today: ${items ?? "a package"} from ${sender}`,
          url: "/settings/packages",
        }));
    },

    "Waiting for your answer": async () => {
      if (!(await isOn(SETTING.replies))) return [];
      return (await listWaiting(db, timezone))
        .filter(({ on }) => on === "me")
        .map(({ says }) => ({ text: says, url: "/settings/replies" }));
    },

    "On tonight": async () =>
      (await listShows(db, day))
        .filter(
          ({ status, waiting, facts: { last } }) =>
            // The newest one, for those who are waiting for it.
            status === "watching" && waiting === 1 && last && last.airs >= inDays(-1),
        )
        .map(({ title, says }) => ({ text: `${title}. ${says}`, url: "/shows" })),

    "Last days to return": async () => {
      if (!(await isOn(SETTING.returns))) return [];
      return (await listReturns(db, day))
        .filter(({ by }) => by <= soon)
        .map(({ item, store, says }) => ({
          text: `${item} from ${store}. ${says}`,
          url: "/settings/returns",
        }));
    },

    "Tax forms": async () => {
      if (!(await isOn(SETTING.tax))) return [];
      return (await listPapers(db, day)).papers
        .filter(({ status, readyOn }) => status === "late" || (readyOn && readyOn >= inDays(-1)))
        .map(({ payer, says }) => ({ text: `${payer}: ${says}`, url: "/settings/tax" }));
    },

    Portfolio: async () => {
      const found = await readAccounts(db);
      if (!found) return [];
      // How each one moved comes from its holdings, as the dashboard only adds that up for all.
      const all = await found.getPage("/dashboard").catch(() => undefined);
      const list = all?.content?.[0]?.text ?? "";
      let holdings: { accountId: string; marketValue: number; percentChange?: number }[] = [];
      try {
        holdings = JSON.parse(list.slice(list.indexOf("\n") + 1));
      } catch {
        // A long list is cut short, and then the worth has to do.
      }
      return found.accounts.map(({ id, name, totalValue }) => {
        const own = holdings.filter(({ accountId }) => accountId === id);
        const worth = own.reduce((sum, { marketValue }) => sum + marketValue, 0);
        const before = own.reduce(
          (sum, { marketValue, percentChange = 0 }) =>
            sum + marketValue / (1 + percentChange / 100),
          0,
        );
        const change = worth - before;
        const moved =
          Math.abs(change) < 0.005
            ? ""
            : `, ${change > 0 ? "up" : "down"} ${dollars(Math.abs(change))} (${Math.abs((change / before) * 100).toFixed(1)}%) on the day`;
        return { text: `${name}: ${dollars(totalValue)}${moved}` };
      });
    },

    "On your cards": async () => {
      if (!(await listBanks(db)).length) return [];
      return (await listAlerts(db, day))
        .filter(({ kind }) => kind !== "subscription")
        .map(({ title, says }) => ({ text: `${title}. ${says}`, url: "/settings/spending" }));
    },

    "Spent yesterday": async () => {
      if (!(await listBanks(db)).length) return [];
      const { count, says } = await reportOf(db, daysOf("yesterday", day)!, day);
      return count ? [{ text: says, url: "/settings/spending" }] : [];
    },
  };

  const sections = await Promise.all(
    Object.entries(parts).map(async ([title, read]) => {
      let timer: NodeJS.Timeout | undefined;
      try {
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("It didn't answer in time.")), PATIENCE_MS);
        });
        return { title, lines: (await Promise.race([read(), late])).slice(0, MOST_LINES) };
      } catch (error) {
        problems.push(`${title} couldn't be looked at. ${(error as Error).message}`);
        return { title, lines: [] };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return { day, sections: sections.filter(({ lines }) => lines.length), problems };
}
