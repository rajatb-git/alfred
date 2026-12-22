import type { PackageRecord, PackageStatus } from "@alfred/shared";
import { all, type Db, run } from "../db/client";
import { newId } from "../lib/ids";

type Row = {
  id: string;
  sender: string;
  items: string | null;
  carrier: string | null;
  tracking: string | null;
  order_number: string | null;
  status: PackageStatus;
  expected: string | null;
  updated_at: string;
  account: string;
  thread_id: string;
};

const DAY_MS = 86_400_000;
/** How long a package stays on the list after its last email. */
const DELIVERED_DAYS = 7;
const OPEN_DAYS = 30;

const toRecord = (row: Row): PackageRecord => ({
  id: row.id,
  sender: row.sender,
  items: row.items ?? undefined,
  carrier: row.carrier ?? undefined,
  tracking: row.tracking ?? undefined,
  order: row.order_number ?? undefined,
  status: row.status,
  expected: row.expected ?? undefined,
  updatedAt: row.updated_at,
  account: row.account,
  threadId: row.thread_id,
});

/** What's on its way, the soonest first, then what came in the last week. */
export async function listPackages(db: Db): Promise<PackageRecord[]> {
  const since = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
  const rows = await all<Row>(
    db,
    `SELECT * FROM packages WHERE updated_at > CASE status WHEN 'delivered' THEN ? ELSE ? END
     ORDER BY status = 'delivered', expected IS NULL, expected, updated_at DESC`,
    [since(DELIVERED_DAYS), since(OPEN_DAYS)],
  );
  return rows.map(toRecord);
}

export async function removePackage(db: Db, id: string): Promise<boolean> {
  return (await run(db, "DELETE FROM packages WHERE id = ?", [id])) > 0;
}

/**
 * Adds a parcel an email told of, or updates the one it's about. Emails come in the order they
 * were sent, so the newest one is right. `delivered` says that it has only now arrived.
 */
export async function savePackage(
  db: Db,
  found: Omit<PackageRecord, "id">,
): Promise<{ delivered: boolean }> {
  const known = await listPackages(db);
  const differs = (a?: string, b?: string) => Boolean(a && b && a !== b);
  // Shops often leave out the numbers, so an email with none that differ is about the only
  // parcel still on its way from that shop, if there's just one.
  const sameShop = known.filter(
    (item) =>
      item.status !== "delivered" &&
      item.sender.toLowerCase() === found.sender.toLowerCase() &&
      !differs(item.tracking, found.tracking) &&
      !differs(item.order, found.order),
  );
  const match =
    known.find((item) => found.tracking && item.tracking === found.tracking) ??
    known.find(
      (item) =>
        found.order && item.order === found.order && !differs(item.tracking, found.tracking),
    ) ??
    (sameShop.length === 1 ? sameShop[0] : undefined);

  const next = {
    ...match,
    ...Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined)),
    id: match?.id ?? newId("pkg", 10),
  } as PackageRecord;
  await run(
    db,
    `INSERT OR REPLACE INTO packages (id, sender, items, carrier, tracking, order_number, status,
       expected, updated_at, account, thread_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      next.id,
      next.sender,
      next.items ?? null,
      next.carrier ?? null,
      next.tracking ?? null,
      next.order ?? null,
      next.status,
      next.expected ?? null,
      next.updatedAt,
      next.account,
      next.threadId,
    ],
  );
  return { delivered: next.status === "delivered" && match?.status !== "delivered" };
}
