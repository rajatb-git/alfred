import type { ManualRecord } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";
import { deleteUpload } from "../uploads/store";

type Row = {
  id: string;
  product: string;
  model: string;
  upload_id: string;
  source_url: string | null;
  created_at: string;
  pages: number | null;
};

const toRecord = (row: Row): ManualRecord => ({
  id: row.id,
  product: row.product,
  model: row.model,
  uploadId: row.upload_id,
  pages: row.pages === null ? undefined : Number(row.pages),
  sourceUrl: row.source_url ?? undefined,
  createdAt: row.created_at,
});

const SELECT =
  "SELECT manuals.*, uploads.pages FROM manuals JOIN uploads ON uploads.id = manuals.upload_id";

export async function listManuals(db: Db): Promise<ManualRecord[]> {
  return (await all<Row>(db, `${SELECT} ORDER BY lower(product), model`)).map(toRecord);
}

export async function addManual(
  db: Db,
  input: { product: string; model: string; uploadId: string; sourceUrl?: string },
): Promise<ManualRecord> {
  const id = newId("man", 10);
  await run(
    db,
    `INSERT INTO manuals (id, product, model, upload_id, source_url, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, input.product, input.model, input.uploadId, input.sourceUrl ?? null, nowIso()],
  );
  return toRecord((await one<Row>(db, `${SELECT} WHERE manuals.id = ?`, [id]))!);
}

/** Forgets a manual and deletes its file. */
export async function removeManual(db: Db, dataDir: string, id: string): Promise<boolean> {
  const row = await one<Row>(db, "SELECT * FROM manuals WHERE id = ?", [id]);
  if (!row) return false;
  await run(db, "DELETE FROM manuals WHERE id = ?", [id]);
  await deleteUpload(db, dataDir, row.upload_id);
  return true;
}
