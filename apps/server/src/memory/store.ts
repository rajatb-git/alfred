import type { MemoryFact } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";

type Row = { id: string; fact: string; category: string | null; created_at: string };

const toFact = (row: Row): MemoryFact => ({
  id: row.id,
  fact: row.fact,
  category: row.category ?? undefined,
  createdAt: row.created_at,
});

const normalise = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "");

export async function listFacts(db: Db): Promise<MemoryFact[]> {
  const rows = await all<Row>(db, "SELECT * FROM memory_facts ORDER BY created_at ASC");
  return rows.map(toFact);
}

/** Adds a fact unless the same one (ignoring case and punctuation) is already known. */
export async function addFact(
  db: Db,
  fact: string,
  category?: string,
): Promise<{ fact: MemoryFact; created: boolean }> {
  const text = normalise(fact);
  if (!text) throw new Error("A fact can't be empty");
  const existing = await one<Row>(db, "SELECT * FROM memory_facts WHERE lower(fact) = lower(?)", [
    text,
  ]);
  if (existing) return { fact: toFact(existing), created: false };
  const row: Row = {
    id: newId("mem", 10),
    fact: text,
    category: category ?? null,
    created_at: nowIso(),
  };
  await run(db, "INSERT INTO memory_facts (id, fact, category, created_at) VALUES (?, ?, ?, ?)", [
    row.id,
    row.fact,
    row.category,
    row.created_at,
  ]);
  return { fact: toFact(row), created: true };
}

export async function updateFact(
  db: Db,
  id: string,
  patch: { fact?: string; category?: string | null },
): Promise<MemoryFact | undefined> {
  const current = await one<Row>(db, "SELECT * FROM memory_facts WHERE id = ?", [id]);
  if (!current) return undefined;
  const next: Row = {
    ...current,
    fact: patch.fact !== undefined ? normalise(patch.fact) : current.fact,
    category: patch.category !== undefined ? patch.category : current.category,
  };
  await run(db, "UPDATE memory_facts SET fact = ?, category = ? WHERE id = ?", [
    next.fact,
    next.category,
    id,
  ]);
  return toFact(next);
}

export async function deleteFact(db: Db, id: string): Promise<boolean> {
  return (await run(db, "DELETE FROM memory_facts WHERE id = ?", [id])) > 0;
}
