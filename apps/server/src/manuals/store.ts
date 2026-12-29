import type { ManualRecord, UpkeepUnit } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";
import { deleteIfUnused } from "../uploads/store";

type Row = {
  id: string;
  product: string;
  model: string;
  upload_id: string | null;
  source_url: string | null;
  bought_on: string | null;
  warranty_until: string | null;
  created_at: string;
  pages: number | null;
};
type UpkeepRow = {
  id: string;
  manual_id: string;
  task: string;
  every: number;
  unit: UpkeepUnit;
  last_done: string | null;
  due: string;
};

/** Everything the owner keeps, with its upkeep, the soonest due first. */
export async function listManuals(db: Db): Promise<ManualRecord[]> {
  const rows = await all<Row>(
    db,
    `SELECT manuals.*, uploads.pages FROM manuals LEFT JOIN uploads ON uploads.id = manuals.upload_id
     ORDER BY lower(product), model`,
  );
  const upkeep = await all<UpkeepRow>(db, "SELECT * FROM upkeep ORDER BY due");
  return rows.map((row) => ({
    id: row.id,
    product: row.product,
    model: row.model,
    uploadId: row.upload_id ?? undefined,
    pages: row.pages === null ? undefined : Number(row.pages),
    sourceUrl: row.source_url ?? undefined,
    boughtOn: row.bought_on ?? undefined,
    warrantyUntil: row.warranty_until ?? undefined,
    upkeep: upkeep
      .filter((task) => task.manual_id === row.id)
      .map(({ id, task, every, unit, due, last_done }) => ({
        id,
        task,
        every: Number(every),
        unit,
        due,
        lastDone: last_done ?? undefined,
      })),
    createdAt: row.created_at,
  }));
}

/** Keeps a product. One kept earlier without a manual gets this one. */
export async function addManual(
  db: Db,
  input: { product: string; model: string; uploadId?: string; sourceUrl?: string },
): Promise<ManualRecord> {
  const { product, model, uploadId, sourceUrl } = input;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const bare = (await listManuals(db)).find(
    (m) => !m.uploadId && same(m.product, product) && (same(m.model, model) || !m.model),
  );
  const id = bare?.id ?? newId("man", 10);
  if (bare) {
    await run(db, "UPDATE manuals SET model = ?, upload_id = ?, source_url = ? WHERE id = ?", [
      model,
      uploadId ?? null,
      sourceUrl ?? null,
      id,
    ]);
  } else {
    await run(
      db,
      `INSERT INTO manuals (id, product, model, upload_id, source_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, product, model, uploadId ?? null, sourceUrl ?? null, nowIso()],
    );
  }
  return (await listManuals(db)).find((manual) => manual.id === id)!;
}

/** Sets when a product was bought and how long its warranty runs; null clears one. */
export async function setDates(
  db: Db,
  id: string,
  dates: { boughtOn?: string | null; warrantyUntil?: string | null },
): Promise<ManualRecord | undefined> {
  if (dates.boughtOn !== undefined) {
    await run(db, "UPDATE manuals SET bought_on = ? WHERE id = ?", [dates.boughtOn, id]);
  }
  if (dates.warrantyUntil !== undefined) {
    await run(db, "UPDATE manuals SET warranty_until = ? WHERE id = ?", [dates.warrantyUntil, id]);
  }
  return (await listManuals(db)).find((manual) => manual.id === id);
}

/** Forgets a product, with its upkeep and its manual's file. */
export async function removeManual(db: Db, dataDir: string, id: string): Promise<boolean> {
  const row = await one<Row>(db, "SELECT * FROM manuals WHERE id = ?", [id]);
  if (!row) return false;
  await run(db, "DELETE FROM upkeep WHERE manual_id = ?", [id]);
  await run(db, "DELETE FROM manuals WHERE id = ?", [id]);
  if (row.upload_id) await deleteIfUnused(db, dataDir, row.upload_id);
  return true;
}
