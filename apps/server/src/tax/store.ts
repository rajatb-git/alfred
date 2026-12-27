import type { TaxPaper, TaxPaperView, TaxState } from "@alfred/shared";
import { dayWords, nameKey } from "../bills/store";
import { all, type Db, run } from "../db/client";
import { newId } from "../lib/ids";
import { addDays, isoDate, parseIsoDate } from "../lib/zoned-time";

/** Forms go out from November on for the year that's ending, and until October for the one before. */
export const taxYear = (today: string) =>
  Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) >= 11 ? 0 : 1);

export async function allPapers(db: Db): Promise<TaxPaper[]> {
  const rows = await all<{ paper: string }>(db, "SELECT paper FROM tax_papers");
  return rows.map(({ paper }) => JSON.parse(paper));
}

export const keepPaper = (db: Db, paper: TaxPaper) =>
  run(db, "INSERT OR REPLACE INTO tax_papers (id, paper) VALUES (?, ?)", [
    paper.id,
    JSON.stringify(paper),
  ]);

/** The day a payer has to have sent a form, from the IRS's own deadlines. */
function dueOn({ forms, year, expectedOn }: TaxPaper): string {
  if (expectedOn) return expectedOn;
  const dayOf = (form: string) => {
    if (form === "K-1") return "03-15";
    if (form.startsWith("5498")) return "05-31";
    // Brokers send several in one, and have until the middle of February.
    if (["1099", "1099-B", "1099-DA", "1099-S"].includes(form)) return "02-15";
    return "01-31";
  };
  const days = forms.map(dayOf).sort();
  return `${year + 1}-${days.at(-1) ?? "02-15"}`;
}

export type TaxNews = Omit<TaxPaper, "id" | "isHidden" | "toldLate">;

/** Adds what an email says to the payer's paper for that year. Gives back the paper if it came. */
export async function savePaper(db: Db, news: TaxNews): Promise<TaxPaper | undefined> {
  const known = (await allPapers(db)).find(
    (paper) => paper.year === news.year && nameKey(paper.payer) === nameKey(news.payer),
  );
  const paper: TaxPaper = {
    id: newId("tax", 8),
    ...known,
    ...Object.fromEntries(Object.entries(news).filter(([, value]) => value !== undefined)),
    payer: known?.payer ?? news.payer,
    year: news.year,
    forms: [...new Set([...(known?.forms ?? []), ...news.forms])],
  };
  // Once it's there, a later email saying that it's coming changes nothing.
  if (known?.readyOn && !news.readyOn) return undefined;
  await keepPaper(db, paper);
  const isNew = news.readyOn && (!known?.readyOn || (news.isCorrected && !known.isCorrected));
  return isNew && !paper.isHidden ? paper : undefined;
}

/**
 * Whoever sent a form for the year before most likely sends one again, so they're on the list
 * from the start of the season.
 */
async function fillFromLastYear(db: Db, year: number): Promise<void> {
  const papers = await allPapers(db);
  const listed = new Set(papers.filter((p) => p.year === year).map((p) => nameKey(p.payer)));
  for (const { payer, forms, ...last } of papers) {
    if (last.year !== year - 1 || last.isHidden || listed.has(nameKey(payer))) continue;
    await keepPaper(db, { id: newId("tax", 8), year, payer, forms });
  }
}

/** This season's forms: the ones that are late first, then the ones to come. */
export async function listPapers(
  db: Db,
  today: string,
): Promise<Pick<TaxState, "year" | "papers" | "summary">> {
  const year = taxYear(today);
  await fillFromLastYear(db, year);
  const papers = (await allPapers(db))
    .filter((paper) => paper.year === year && !paper.isHidden)
    .map((paper): TaxPaperView => {
      if (paper.readyOn) {
        const says = `${paper.isCorrected ? "A corrected one is ready" : "Ready"} since ${dayWords(paper.readyOn)}.`;
        return { ...paper, status: "ready", says };
      }
      const due = dueOn(paper);
      // A deadline on a weekend moves to the Monday, and the post takes a few days.
      const isLate = today > isoDate(addDays(parseIsoDate(due)!, 5));
      const says = isLate
        ? `Not here yet, and it was due by ${dayWords(due)}. Look on their site or ask them.`
        : `Still to come, due by ${dayWords(due)}.`;
      return { ...paper, status: isLate ? "late" : "coming", says };
    });
  const rank = { late: 0, coming: 1, ready: 2 };
  papers.sort((a, b) => rank[a.status] - rank[b.status] || a.payer.localeCompare(b.payer));
  const missing = papers.filter(({ status }) => status !== "ready").map(({ payer }) => payer);
  let summary = `No tax forms for ${year} on the list yet.`;
  if (missing.length) {
    summary = `${papers.length - missing.length} of ${papers.length} tax forms for ${year} are here. Still to come: ${missing.join(", ")}.`;
  } else if (papers.length) {
    summary = `Every tax form on the list for ${year} is here.`;
  }
  return { year, papers, summary };
}
