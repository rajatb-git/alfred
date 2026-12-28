import { z } from "zod";
import { type Db, run } from "../db/client";
import { bodyText, header, timestampOf } from "../google/gmail/format";
import { askAboutEmail, dayWritten, type NewMail, unreadMail } from "../google/gmail/new-mail";
import type { SavedWatch } from "../google/gmail/watch";
import { DAY_MS, isoDate, localParts } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { allPapers, keepPaper, listPapers, savePaper, type TaxNews, taxYear } from "./store";

const NOTIFY_HOUR = 9;

const SUBJECTS = [
  "tax form",
  "tax forms",
  "tax document",
  "tax documents",
  "tax statement",
  "tax statements",
  "tax package",
  "tax reporting",
  "1099",
  "W-2",
  "W2",
  "1098",
  "1095",
  "5498",
  "K-1",
  "year-end",
];
// Last season's show who will send one again.
const QUERY = `newer_than:400d -in:sent -category:promotions {${SUBJECTS.map((word) => `subject:"${word}"`).join(" ")}}`;

const SYSTEM = `You read one email and say whether it's about a tax form that a company or employer has made for the owner, such as a W-2, a 1099 or a 1098.
Answer with one JSON object and nothing else:
{"kind": "ready" | "coming" | "other", "payer": "...", "year": 2026, "expected": "YYYY-MM-DD"}
- kind is ready when the form can be looked at, downloaded or was posted. It's coming when the email says it will be ready later. It's other for tax software, tax advice, tax payments, refunds, a form the owner has to fill in, and adverts.
- payer is who made the form: the bank, broker or employer, such as Fidelity.
- year is the tax year the form is for, when the email says it.
- expected is the day it will be ready, only for coming and only when the email gives a day.
- Leave out anything the email doesn't say.`;

const answerSchema = z.object({
  kind: z.enum(["ready", "coming", "other"]),
  payer: z.string().trim().min(1).max(80),
  year: z.union([z.number(), z.string()]).nullish(),
  expected: z.string().max(40).nullish(),
});

const FORMS = /\b(W-?2|1099(?:-[A-Z]{1,4})?|1098(?:-[A-Z])?|1095-[ABC]|5498(?:-[A-Z]+)?|K-1)\b/gi;

/** They write "your 1099s are waiting" to sell, and small models believe it. */
const SELLERS = /turbotax|h&?r ?block|taxact|freetaxusa|taxslayer|jackson ?hewitt|credit ?karma/i;
const SELLING =
  /\b((biggest|max(imum)?|bigger) refund|(start|file) (your )?(taxes )?(for )?free|start your taxes)\b/i;

/** What an email says about a tax form, less what the model made up. */
export async function readTaxEmail(
  { client, message }: NewMail,
  timezone: string,
): Promise<TaxNews | undefined> {
  if (SELLERS.test(header(message, "From")) || SELLING.test(bodyText(message))) return undefined;
  const answer = answerSchema.safeParse(await askAboutEmail(message, timezone, SYSTEM, "tax"));
  if (!answer.success || answer.data.kind === "other") return undefined;
  const { kind, payer, expected } = answer.data;
  const about = `${header(message, "Subject")} ${bodyText(message)}`;
  const sentOn = isoDate(localParts(Date.parse(timestampOf(message)), timezone));
  // An email from January 2027 is about 2026, or a corrected form for 2025. It can't be about 2027,
  // which small models take from a date in it.
  const said = Number(answer.data.year);
  const usual = taxYear(sentOn);
  const year = said === usual - 1 && about.includes(String(said)) ? said : usual;
  const forms = [...about.matchAll(FORMS)].map(([form]) =>
    form.toUpperCase().replace(/^W2$/, "W-2"),
  );
  // "1099" says nothing more next to a 1099-DIV.
  const named = forms.filter((form) => !forms.some((other) => other.startsWith(`${form}-`)));
  // "Your 2026 forms will be ready by February 16" is about a day in 2027.
  const withoutTaxYear = about.replaceAll(String(year), "");
  return {
    payer,
    year,
    forms: [...new Set(named)].slice(0, 8),
    readyOn: kind === "ready" ? sentOn : undefined,
    expectedOn: kind === "coming" ? dayWritten(withoutTaxYear, sentOn, expected) : undefined,
    isCorrected: (kind === "ready" && /\bcorrected\b/i.test(about)) || undefined,
    account: client.account.email,
    threadId: message.threadId,
  };
}

/** Says once of each form that should have been here by now. */
export async function tellOfLate(db: Db, timezone: string): Promise<void> {
  const now = localParts(Date.now(), timezone);
  if (now.hour < NOTIFY_HOUR) return;
  const { papers } = await listPapers(db, isoDate(now));
  for (const { status, says, ...paper } of papers) {
    if (status !== "late" || paper.toldLate) continue;
    await keepPaper(db, { ...paper, toldLate: true });
    await sendPush(db, {
      title: `No tax form from ${paper.payer} yet`,
      body: says,
      url: "/settings/tax",
      tag: paper.id,
    });
  }
}

export async function lookForTaxPapers(db: Db, watch: SavedWatch): Promise<string[]> {
  const { mail, problems } = await unreadMail(db, "tax_emails", QUERY);
  for (const item of mail) {
    // An email that couldn't be read, with Ollama off, is tried again at the next look.
    const news = await readTaxEmail(item, watch.timezone);
    await run(db, "INSERT OR IGNORE INTO tax_emails (id) VALUES (?)", [item.key]);
    const came = news && (await savePaper(db, news));
    const sentAt = timestampOf(item.message);
    if (!came || sentAt < watch.since || Date.parse(sentAt) < Date.now() - 3 * DAY_MS) continue;
    const { summary } = await listPapers(db, isoDate(localParts(Date.now(), watch.timezone)));
    const forms = came.forms.join(", ") || "tax form";
    await sendPush(db, {
      title: came.isCorrected
        ? `${came.payer} sent a corrected tax form`
        : `Your tax form from ${came.payer} is ready`,
      body: came.isCorrected
        ? `Use the new ${forms} for ${came.year}, not the first one.`
        : `${forms} for ${came.year}. ${summary}`,
      url: "/settings/tax",
      tag: came.id,
    });
  }
  await tellOfLate(db, watch.timezone);
  return problems;
}

/** A payer on this season's list by their name, for what the owner says of one. */
export async function findPaper(db: Db, payer: string, today: string) {
  const wanted = payer.trim().toLowerCase();
  const { papers } = await listPapers(db, today);
  const fits = papers.filter((paper) => paper.payer.toLowerCase().includes(wanted));
  const whole = await allPapers(db);
  return fits.length === 1 ? whole.find(({ id }) => id === fits[0]!.id) : undefined;
}
