// Tries the owner's model on everyday requests, with pretend accounts and a data folder of its own.
// It's a process of its own, started by routes.ts, so none of it can touch the real accounts.
import { BUILTIN_TOOLSETS, type CheckupResult, type PhoneNotification } from "@alfred/shared";
import type { UIMessage } from "ai";
import { createAgents } from "../agents";
import { readEmail as readBill } from "../bills/check";
import { keepBill } from "../bills/store";
import { bootstrap } from "../bootstrap";
import { startReply } from "../chat/route";
import { seal } from "../crypto/secret-box";
import { run } from "../db/client";
import { saveAccount } from "../google/accounts";
import type { NewMail } from "../google/gmail/new-mail";
import type { SavedWatch } from "../google/gmail/watch";
import { addDays, isoDate, localParts } from "../lib/zoned-time";
import { setMcpFetch } from "../mcp/http";
import { createServer } from "../mcp/store";
import { resolveDefaultModelId, setModelOverride } from "../models/registry";
import { readEmail as readPackage } from "../packages/check";
import { savePackage } from "../packages/store";
import { readEnd } from "../replies/check";
import { readReturn } from "../returns/check";
import type { Services } from "../services";
import { SETTING, setSetting } from "../settings/store";
import { readTaxEmail } from "../tax/check";
import { savePaper, taxYear } from "../tax/store";
import { installFakeGoogle } from "../testing/fake-google-world";
import { installFakeHomeAssistant } from "../testing/fake-home-assistant";
import { createFakeMcpServer } from "../testing/fake-mcp-server";
import { defaultFakeScript } from "../testing/fake-script";
import { fakeWeb } from "../testing/fake-web";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { readEmail as readBookings } from "../trips/check";
import { addBooking, saveTrip } from "../trips/store";
import { setWebOverride } from "../web/override";
import { type ChatCase, chatCases, type EmailCase, emailCases, messageOf } from "./cases";

const HOME = "alex@fernhill.example";
const PATIENCE_MS = 3 * 60_000;
const timezone = process.env.FAKE_TIMEZONE ?? "UTC";

/** What's on the pretend phone. */
const NOTIFICATIONS: PhoneNotification[] = [
  {
    key: "1",
    app: "WhatsApp",
    from: "Sam Carter",
    texts: ["Are you on your way?", "The table is ready."],
    isMessage: true,
    canReply: true,
  },
  {
    key: "2",
    app: "Harbour Bank",
    from: "Card used",
    texts: ["$12.40 at Fernhill Market"],
    isMessage: false,
    canReply: false,
  },
];

/** A life to ask about: accounts, a house, bills, a trip and so on. */
async function pretend({ db, config }: Services): Promise<string> {
  installFakeGoogle(config);
  installFakeHomeAssistant();
  setWebOverride(fakeWeb);
  setMcpFetch(createFakeMcpServer({ dashboard: true }).fetch);

  const day = (days: number) => isoDate(addDays(localParts(Date.now(), timezone), days));
  const now = new Date().toISOString();
  const scopes = [
    "gmail.modify",
    "calendar.events",
    "tasks",
    "drive.readonly",
    "contacts.readonly",
  ];
  await saveAccount(db, {
    email: HOME,
    name: "Alex",
    scopes: scopes.map((scope) => `https://www.googleapis.com/auth/${scope}`),
    refreshToken: `refresh-${HOME}`,
  });
  await setSetting(db, SETTING.homeAssistant, {
    name: "Home",
    url: "http://home.example:8123",
    token: seal("token"),
    connectedAt: now,
  });
  const server = await createServer(db, {
    name: "Portfolio Dashboard",
    url: "http://portfolio.example/mcp",
  });
  // Looked through only now, so that no tool reads the pretend mail first.
  const checkedAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  const watch: SavedWatch = { enabled: true, timezone, since: now, checkedAt, error: null };
  for (const key of ["bills", "packages", "returns", "tax", "replies"] as const) {
    await setSetting(db, SETTING[key], watch);
  }
  await keepBill(db, {
    id: "bill_power",
    payee: "Lakeshore Power",
    kind: "bill",
    amount: 142.36,
    currency: "USD",
    due: day(3),
    status: "due",
    payments: 1,
    sender: "lakeshorepower.example",
    updatedAt: now,
    account: HOME,
    threadId: "t-power",
  });
  await savePackage(db, {
    sender: "Ridgeline Outdoor",
    items: "A tent",
    status: "out_for_delivery",
    expected: day(0),
    updatedAt: now,
    account: HOME,
    threadId: "t-parcel",
  });
  await savePaper(db, { payer: "Acme", year: taxYear(day(0)), forms: ["W-2"] });
  const waiting = {
    id: `${HOME} t-lunch`,
    on: "me",
    person: "Mum <mum@fernhill.example>",
    subject: "Sunday lunch",
    what: "Could you bring the folding chairs?",
    at: now,
    account: HOME,
    threadId: "t-lunch",
  };
  await run(db, "INSERT INTO replies (id, message_id, at, waiting) VALUES (?, 'm', ?, ?)", [
    waiting.id,
    now,
    JSON.stringify(waiting),
  ]);
  await run(db, "INSERT INTO spending_banks (id, bank) VALUES ('b', ?)", [
    JSON.stringify({ id: "b", name: "Harbour Bank", accounts: [], token: "", checkedAt }),
  ]);
  const groceries = { accountId: "a", amount: 84.2, merchant: "Fernhill Market" };
  await run(db, "INSERT INTO spending (id, bank_id, date, spent) VALUES ('s', 'b', ?, ?)", [
    `${day(0).slice(0, 7)}-01`,
    JSON.stringify({ ...groceries, category: "Groceries", pending: false }),
  ]);
  const trip = await saveTrip(db, {
    title: "Lisbon",
    destination: "Lisbon",
    startsOn: day(20),
    endsOn: day(25),
  });
  await addBooking(db, trip.id, {
    kind: "flight",
    title: "AA 41",
    start: `${day(20)}T09:40`,
    from: "Chicago",
    to: "Lisbon",
  });
  return server.id;
}

/** Says something to Alfred in a new chat, and looks at what he did. */
async function tryChat(
  s: Services,
  { ask, onPhone, tools, input, mustAsk, says }: ChatCase,
  serverId: string,
): Promise<Pick<CheckupResult, "isOk" | "got">> {
  const reply = await startReply(
    s,
    {
      id: `check-${Math.random().toString(36).slice(2)}`,
      messages: [{ id: "q", role: "user", parts: [{ type: "text", text: ask }] }],
      trigger: "submit-message",
      toolsets: [...BUILTIN_TOOLSETS, `mcp:${serverId}`],
      think: false,
      timezone,
    },
    onPhone
      ? {
          voice: true,
          onPhone,
          notifications: NOTIFICATIONS,
          canSeeScreen: true,
          screen: { app: "Maps", text: "Thai Basil\n4.6 (812)\nThai restaurant\nOpen until 9 PM" },
        }
      : {},
  );
  if ("error" in reply) throw new Error(reply.error);
  void reply.stream.cancel();
  const message: UIMessage | undefined = await reply.saved;
  const calls: { name: string; input: string; state: string }[] = [];
  let text = "";
  for (const part of message?.parts ?? []) {
    if (part.type === "text") text += `${part.text} `;
    if (!part.type.startsWith("tool-") || !("state" in part)) continue;
    const name = part.type.slice("tool-".length);
    const given = JSON.stringify("input" in part ? part.input : {}) ?? "";
    const output = "output" in part ? (part.output as { error?: unknown } | null) : null;
    const state = output?.error ? "failed" : (part.state ?? "");
    if (name !== "use_tools") calls.push({ name, input: given, state });
  }
  const isRight = calls.some(
    (call) =>
      tools?.some(
        (tool) => call.name === tool || (tool.startsWith("_") && call.name.endsWith(tool)),
      ) &&
      (!input || input.test(call.input)) &&
      call.state === (mustAsk ? "approval-requested" : "output-available"),
  );
  const used = calls.map(({ name, input: given, state }) => `${name} ${given} (${state})`);
  return {
    isOk: (!tools || (tools.length ? isRight : !calls.length)) && (!says || says.test(text)),
    got: [used.join("\n") || "Used no tools.", text.trim() && `Said: ${text.trim()}`]
      .filter(Boolean)
      .join("\n")
      .slice(0, 1500),
  };
}

type Reader = (mail: NewMail, timezone: string) => Promise<unknown>;
const READERS: Record<EmailCase["reader"], Reader> = {
  return: readReturn,
  tax: readTaxEmail,
  bill: readBill,
  package: ({ client, message }, zone) => readPackage(client, message, zone),
  booking: readBookings,
  reply: ({ message }: NewMail) => readEnd([message], [HOME]),
};

async function tryEmail(item: EmailCase): Promise<Pick<CheckupResult, "isOk" | "got">> {
  const client = { account: { email: HOME } };
  const mail = { client, message: messageOf(item, HOME), key: "k" } as unknown as NewMail;
  const found = await READERS[item.reader](mail, timezone);
  const isEmpty = !found || (Array.isArray(found) && !found.length);
  return {
    isOk: item.read ? item.read.test(JSON.stringify(found) ?? "") : isEmpty,
    got: isEmpty ? "Found nothing in it." : `Read: ${JSON.stringify(found)}`.slice(0, 1500),
  };
}

const services = await bootstrap(createAgents);
if (services.config.fakeModel) {
  setModelOverride(() => scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
}
const modelId = await resolveDefaultModelId();
if (modelId !== services.config.defaultModel && !services.config.fakeModel) {
  throw new Error("That model isn't in Ollama any more.");
}
const serverId = await pretend(services);
const checks = [
  ...chatCases(timezone).map((item) => ({
    ask: item.ask,
    want: item.want,
    run: () => tryChat(services, item, serverId),
  })),
  ...emailCases(timezone).map((item) => ({
    ask: item.name,
    want: item.want,
    run: () => tryEmail(item),
  })),
];
process.send?.({ total: checks.length });
for (const { ask, want, run: attempt } of checks) {
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("It took more than 3 minutes.")), PATIENCE_MS);
  });
  const outcome = await Promise.race([attempt(), late]).catch((error: Error) => ({
    isOk: false,
    got: error.message,
  }));
  clearTimeout(timer);
  const seconds = Math.round((Date.now() - started) / 1000);
  const result: CheckupResult = { ask, want, ...outcome, seconds };
  process.send?.({ result });
}
process.exit(0);
