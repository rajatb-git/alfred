import type { ReturnRecord, ReturnView } from "@alfred/shared";
import { dayWords, inDays, nameKey } from "../bills/store";
import { all, type Db, run } from "../db/client";
import { newId } from "../lib/ids";

export async function allReturns(db: Db): Promise<ReturnRecord[]> {
  const rows = await all<{ item: string }>(db, "SELECT item FROM returns");
  return rows.map(({ item }) => JSON.parse(item));
}

export const keepReturn = (db: Db, item: ReturnRecord) =>
  run(db, "INSERT OR REPLACE INTO returns (id, item) VALUES (?, ?)", [
    item.id,
    JSON.stringify(item),
  ]);

export type ReturnNews = Omit<ReturnRecord, "id" | "by" | "item"> & {
  item?: string;
  by?: string;
  /** It's on its way back, or refunded. */
  isReturned?: boolean;
};

/** Adds what an email says to the purchase it's about, or starts a new one. */
export async function saveReturn(db: Db, news: ReturnNews): Promise<void> {
  const { isReturned, by, sentBackOn, ...said } = news;
  const known = (await allReturns(db)).find(
    (item) =>
      nameKey(item.store) === nameKey(news.store) &&
      (item.order && news.order
        ? item.order === news.order
        : (news.threadId && item.threadId === news.threadId) ||
          item.item.toLowerCase() === news.item?.toLowerCase()),
  );
  if (isReturned) {
    // Kept even when nothing's known of the order, as its refund can still go missing.
    const { store, price, item = "your order" } = news;
    const back = known ?? { id: newId("ret", 8), store, item, price, by: sentBackOn ?? "" };
    await keepReturn(db, {
      ...back,
      isDone: true,
      sentBackOn: known?.sentBackOn ?? sentBackOn,
    });
    return;
  }
  if (!by) return;
  const given = Object.fromEntries(Object.entries(said).filter(([, value]) => value !== undefined));
  // A day that was written down beats one that was counted, and later emails know better.
  const day =
    known && news.isEstimate && (!known.isEstimate || known.by > by)
      ? { by: known.by, isEstimate: known.isEstimate }
      : { by, isEstimate: news.isEstimate };
  const item = known?.item ?? news.item ?? "your order";
  await keepReturn(db, { id: newId("ret", 8), ...known, ...given, item, ...day } as ReturnRecord);
}

/** What can still go back, the soonest first. */
export async function listReturns(db: Db, today: string): Promise<ReturnView[]> {
  return (await allReturns(db))
    .filter((item) => !item.isDone && item.by >= today)
    .sort((a, b) => a.by.localeCompare(b.by))
    .map((item) => {
      const day = `${dayWords(item.by)} (${inDays(item.by, today)})`;
      return {
        ...item,
        says: item.isEstimate
          ? `Can go back until about ${day}, counted from the email. Check the store's own page.`
          : `Can go back until ${day}.`,
      };
    });
}
