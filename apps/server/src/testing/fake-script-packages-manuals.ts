import type {
  BillsListResult,
  ManualFindResult,
  PackagesListResult,
  RepliesResult,
  ReturnsResult,
  ShowSuggestResult,
  ShowUpdateResult,
  SpendingReport,
  TaxResult,
  TripsListResult,
} from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import type { ScriptStep } from "./mock-model";

const call = (toolName: string, input: Record<string, unknown>): ScriptStep => ({
  toolCalls: [{ toolName, input }],
});

/** What the fake model does when asked about parcels or manuals. */
export function thingsStep(text: string): ScriptStep | undefined {
  const lower = text.toLowerCase();
  if (/\bwhat did we spend\b/.test(lower)) {
    return call(TOOL.spendingReport, { period: "this_month" });
  }
  if (/\bwhat bills are due\b/.test(lower)) return call(TOOL.billsList, {});
  if (/\bwho's waiting\b/.test(lower)) return call(TOOL.repliesList, {});
  if (/\bstill return\b/.test(lower)) return call(TOOL.returnsList, {});
  if (/\btax forms\b/.test(lower)) return call(TOOL.taxList, {});
  if (/\b(arriving|parcels?|packages?)\b/.test(lower)) return call(TOOL.packagesList, {});
  if (/\bsave the manual\b/.test(lower)) {
    return call(TOOL.manualsSave, {
      product: "Espresso machine",
      model: "Lumo EM500",
    });
  }
  if (/\bclean my espresso machine\b/.test(lower)) {
    return call(TOOL.manualsFind, { product: "espresso machine", question: "cleaning cycle" });
  }
  if (/\bdescale (it|the espresso machine) every\b/.test(lower)) {
    return call(TOOL.manualsUpkeep, {
      product: "espresso machine",
      task: "Descale",
      every: 3,
      unit: "month",
    });
  }
  if (/\bi (just )?descaled\b/.test(lower)) {
    return call(TOOL.manualsDone, { product: "espresso machine", task: "descale" });
  }
  // A long way off, so it never fires while the tests run.
  const reminder = /\bremind me to (.+?)( every week)?$/i.exec(text);
  if (reminder) {
    return call(TOOL.remindersAdd, {
      text: reminder[1],
      at: `${new Date().getFullYear() + 1}-06-01T18:00`,
      ...(reminder[2] ? { unit: "week" } : {}),
    });
  }
  const watched = /^we finished season (\d) of (.+?), loved it/i.exec(text);
  if (watched) {
    const [, season, title] = watched;
    return call(TOOL.showsUpdate, {
      title,
      season: Number(season),
      status: "watching",
      rating: "loved",
    });
  }
  if (/\bwatch tonight\b/.test(lower)) return call(TOOL.showsSuggest, {});
  if (/\bwhat time is my flight\b/.test(lower)) return call(TOOL.tripsList, {});
  if (/\bthai food near me\b/.test(lower)) {
    return call(TOOL.placesFind, { query: "Thai food", openNow: true });
  }
  const place = /\bnavigate to (.+?)\W*$/.exec(lower);
  if (place) return call(TOOL.phoneNavigate, { to: place[1] });
  if (/^read my messages/.test(lower)) return call(TOOL.phoneNotifications, {});
  if (/\bon my screen\b/.test(lower)) return call(TOOL.phoneScreen, { question: text });
  const answer = /^(?:tell|answer) (?!me\b)(\S+) (.+)$/i.exec(text);
  if (answer) return call(TOOL.phoneText, { to: answer[1], text: answer[2] });
  const sms = /^text (\S+) (.+)$/i.exec(text);
  if (sms) return call(TOOL.phoneText, { to: sms[1], text: sms[2] });
  if (/\bdrive to work\b/.test(lower)) return call(TOOL.placesDrive, { to: "work" });
  if (/\bpriya's number\b/.test(lower)) return call(TOOL.contactsFind, { name: "Priya" });
  if (/\bsplit the bill\b/.test(lower)) {
    return call(TOOL.calculate, { expression: "(247.60 + 18.5%) / 3" });
  }
  if (/\bdid the bears win\b/.test(lower)) return call(TOOL.sports, { team: "Bears" });
  if (/\beggs to the shopping list\b/.test(lower)) {
    return call(TOOL.tasksAdd, { title: "Eggs", list: "shopping list" });
  }
  if (/\bwhat's the weather\b/.test(lower)) return call(TOOL.weather, {});
  if (/\bany questions about my trips\b/.test(lower)) return call(TOOL.tripsList, {});
  if (/\bbuild (a|the) page for my lisbon trip\b/.test(lower)) {
    return call(TOOL.tripsBuild, { trip: "Lisbon", wishes: "Easy days, good coffee" });
  }
  if (/\bportuguese phrases\b/.test(lower)) {
    return call(TOOL.tripsSection, {
      trip: "Lisbon",
      title: "A few words of Portuguese",
      kind: "facts",
      items: [{ title: "Obrigado", text: "Thank you, if you're a man." }],
    });
  }
  return undefined;
}

/** What the fake model says once one of those tools has answered. */
export function thingsAnswer(toolName: string, value: Record<string, unknown>): string | undefined {
  if (
    !/^(packages|bills|returns|tax|replies|spending|manuals|reminders|trips|weather|shows)_/.test(
      toolName,
    )
  )
    return undefined;
  if (typeof value.error === "string") return `That didn't work: ${value.error}`;
  if (toolName === TOOL.showsUpdate) return (value as ShowUpdateResult).show?.says ?? "Which one?";
  if (toolName === TOOL.showsSuggest) {
    const [first] = (value as ShowSuggestResult).suggestions ?? [];
    return first ? `${first.title}. ${first.why}` : "Tell me what you loved first.";
  }
  if (toolName === TOOL.weather) return `${value.now}.`;
  if (toolName === TOOL.spendingReport) return (value as unknown as SpendingReport).says;
  if (toolName === TOOL.billsList) {
    const { bills, total } = value as unknown as BillsListResult;
    return `${bills.map((bill) => `${bill.payee}: ${bill.says}`).join(" ")} ${total ?? ""}`;
  }
  if (toolName === TOOL.repliesList) {
    return (value as RepliesResult).waiting?.map(({ says }) => says).join(" ") || "Nobody.";
  }
  if (toolName === TOOL.returnsList) {
    const { returns = [] } = value as ReturnsResult;
    return returns.map(({ item, says }) => `${item}: ${says}`).join(" ") || "Nothing.";
  }
  if (toolName === TOOL.taxList) return (value as TaxResult).summary ?? "None.";
  if (toolName === TOOL.packagesList) {
    const due = (value as PackagesListResult).packages.filter((p) => p.arrives === "today");
    return due.length
      ? `Arriving today: ${due.map((p) => p.sender).join(", ")}.`
      : "Nothing today.";
  }
  if (toolName === TOOL.tripsList) {
    const [trip] = (value as unknown as TripsListResult).trips;
    if (trip?.questions?.length) return `I'm not sure of one thing. ${trip.questions[0]!.text}`;
    const flight = trip?.bookings[0];
    return flight ? `${flight.title} leaves at ${flight.start.slice(11)}.` : "No trips yet.";
  }
  if (toolName !== TOOL.manualsFind && toolName !== TOOL.manualsSave) return "That's done.";
  if (toolName === TOOL.manualsSave) return "I've kept it, so you can just ask me from now on.";
  const { pages } = value as ManualFindResult;
  return `Put the cleaning disc and a tablet in the basket (page ${pages[0]?.page}).`;
}

/** The fake model's reading of a shipping email. */
export function parcelsIn(prompt: string): string {
  const sent = /Sent: \w+ (\d+ \w+ \d+)/.exec(prompt)?.[1];
  const day = sent && new Date(`${sent} UTC`).toISOString().slice(0, 10);
  if (prompt.includes("Ridgeline")) {
    const parcel = {
      kind: "goods",
      sender: "Ridgeline Outdoor",
      carrier: "Parcel Post",
      expected: day,
    };
    // The number isn't in the email, as a model might make one up.
    return JSON.stringify({
      packages: [{ ...parcel, status: "out_for_delivery", tracking: "PP999999" }],
    });
  }
  if (prompt.includes("CK-20418")) {
    const status = prompt.includes("delivered") ? "delivered" : "ordered";
    const items = "Two stoneware mugs";
    return JSON.stringify({
      packages: [
        {
          kind: "goods",
          sender: "Clay & Kiln",
          items,
          order: "Order CK-20418",
          status,
          carrier: "N/A",
        },
        { kind: "meal", sender: "Thai Basil", status },
      ],
    });
  }
  return '{"packages": []}';
}

/** The fake model's reading of a billing email, with what a small one makes up. */
export function billsIn(prompt: string): string {
  const bill = (said: object) => JSON.stringify({ bills: [said] });
  if (prompt.includes("could not process")) {
    return bill({ kind: "subscription", event: "failed", payee: "Fernhill Radio" });
  }
  if (prompt.includes("Fernhill Radio")) {
    const amount = Number(/£(\d+\.\d\d)/.exec(prompt)?.[1]);
    const radio = { kind: "subscription", event: "paid", payee: "Fernhill Radio", currency: "£" };
    return bill({ ...radio, amount, every: "year", next: "2031-01-01" });
  }
  if (prompt.includes("7719")) {
    const date = /\d{4}-\d\d-\d\d/.exec(prompt)?.[0];
    const power = { kind: "bill", event: "due", payee: "Lakeshore Power", account: "7719" };
    return bill({ ...power, amount: "£142.36", currency: "GBP", date, autopay: true });
  }
  return '{"bills": []}';
}

/** The fake model's reading of a booking email. */
export function bookingsIn(prompt: string): string {
  const [there = "", back = ""] = prompt.match(/\d{4}-\d\d-\d\d/g) ?? [];
  if (prompt.includes("ATL7QX")) {
    const flight = { kind: "flight", status: "booked", confirmation: "ATL7QX" };
    return JSON.stringify({
      bookings: [
        {
          ...flight,
          title: "AA 41",
          from: "London",
          to: "Lisbon",
          start: `${there}T09:40`,
          end: `${there}T12:25`,
        },
        {
          ...flight,
          title: "AA 48",
          from: "Lisbon",
          to: "London",
          start: `${back}T18:10`,
          // The email says 20:50; a small model might not.
          end: `${back}T21:15`,
        },
      ],
    });
  }
  if (prompt.includes("CZ-55018")) {
    return JSON.stringify({
      bookings: [
        {
          kind: "stay",
          status: "booked",
          title: "Casa Azul",
          place: "Rua das Flores 12, Lisbon",
          city: "Lisbon",
          start: `${there}T15:00`,
          end: `${back}T11:00`,
          confirmation: "CZ-55018",
        },
      ],
    });
  }
  return '{"bookings": []}';
}

/** The fake model's reading of a calendar event. */
export function eventIn(prompt: string): string {
  const title = /Event: (.+)/.exec(prompt)?.[1] ?? "";
  if (title.includes("Fado")) {
    // The city is in the event; a made-up one wouldn't be.
    return JSON.stringify({ kind: "activity", title: "Fado night", city: "Lisbon" });
  }
  const flight = /\b([A-Z]{2} \d+)\b.* to (\w+)/.exec(title);
  if (flight) {
    const [, title, to] = flight;
    // Small models often give one city as both.
    return JSON.stringify({ kind: "flight", title, from: to, to });
  }
  const stay = /^Stay at (.+?)(?:, (\w+))?$/.exec(title);
  if (stay) return JSON.stringify({ kind: "stay", title: stay[1], city: stay[2] });
  const away = /^(\w+) with /.exec(title);
  return JSON.stringify(away ? { kind: "trip", city: away[1] } : { kind: "none" });
}

/** The fake model's part of a trip's page. */
export function tripPart(prompt: string): string {
  const day = /The days: (\d{4}-\d\d-\d\d)/.exec(prompt)?.[1];
  const items = prompt.includes('"See and do"')
    ? [
        {
          title: "Castelo de São Jorge",
          text: "A castle with the whole city below it.",
          source: 1,
        },
        { title: "Tram 28", text: "The slow way over the hills.", source: 99 },
      ]
    : prompt.includes('"Eat and drink"')
      ? [{ title: "Time Out Market", text: "A bit of everything under one roof." }]
      : prompt.includes('"Packing list"')
        ? [{ title: "Walking shoes" }, { title: "Plug adapter" }]
        : prompt.includes('"Ideas for each day"')
          ? [
              { title: "Settle in", text: "A walk down to the river.", day },
              { title: "Not a day of this trip", day: "1999-01-01" },
            ]
          : [{ title: "Money", text: "Cards work nearly everywhere." }];
  return JSON.stringify({ items });
}

/** The fake model's reading of emails about returns and tax forms, and of what waits for an answer. */
export function returnIn(prompt: string): string {
  if (!prompt.includes("OE-7731")) return '{"kind": "other", "store": "Someone"}';
  const returnBy = /\d{4}-\d\d-\d\d/.exec(prompt)?.[0];
  const jacket = { store: "Oak & Ember", item: "Waxed jacket", price: "£120.00", order: "OE-7731" };
  return JSON.stringify({ kind: "goods", ...jacket, returnBy });
}

export const taxFormIn = (prompt: string) =>
  prompt.includes("Harbour")
    ? '{"kind": "ready", "payer": "Harbour Brokerage"}'
    : '{"kind": "other", "payer": "Someone"}';

export function answerNeeded(prompt: string): string {
  const [, question] = /\n\n[\s\S]*?([^.!?\n]{4,120}\?)/.exec(prompt) ?? [];
  return JSON.stringify(
    question ? { needsAnswer: true, what: question.trim() } : { needsAnswer: false },
  );
}
