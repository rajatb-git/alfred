import type { MessageRecord, ThreadRecord, ThreadSearchHit, ThreadStatus } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";
import { deleteIfUnused } from "../uploads/store";

type ThreadRow = {
  id: string;
  title: string | null;
  status: ThreadStatus;
  created_at: string;
  updated_at: string;
};

const toThread = (row: ThreadRow): ThreadRecord => ({
  id: row.id,
  title: row.title,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export async function listThreads(db: Db): Promise<ThreadRecord[]> {
  const rows = await all<ThreadRow>(db, "SELECT * FROM threads ORDER BY updated_at DESC");
  return rows.map(toThread);
}

export async function getThread(db: Db, id: string): Promise<ThreadRecord | undefined> {
  const row = await one<ThreadRow>(db, "SELECT * FROM threads WHERE id = ?", [id]);
  return row ? toThread(row) : undefined;
}

export async function createThread(
  db: Db,
  input: { id?: string; title?: string; status?: ThreadRow["status"] } = {},
): Promise<ThreadRecord> {
  const now = nowIso();
  const row: ThreadRow = {
    id: input.id ?? newId("thr"),
    title: input.title ?? null,
    status: input.status ?? "regular",
    created_at: now,
    updated_at: now,
  };
  await run(
    db,
    "INSERT INTO threads (id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    [row.id, row.title, row.status, row.created_at, row.updated_at],
  );
  return toThread(row);
}

export async function updateThread(
  db: Db,
  id: string,
  patch: { title?: string | null; status?: ThreadStatus },
): Promise<ThreadRecord | undefined> {
  const current = await one<ThreadRow>(db, "SELECT * FROM threads WHERE id = ?", [id]);
  if (!current) return undefined;
  const next: ThreadRow = {
    ...current,
    title: patch.title !== undefined ? patch.title : current.title,
    status: patch.status ?? current.status,
    updated_at: nowIso(),
  };
  await run(db, "UPDATE threads SET title = ?, status = ?, updated_at = ? WHERE id = ?", [
    next.title,
    next.status,
    next.updated_at,
    id,
  ]);
  return toThread(next);
}

/** Deletes a chat with the files in it, unless another chat, a manual or a trip has them too. */
export async function deleteThread(db: Db, dataDir: string, id: string): Promise<boolean> {
  const written = (await listMessages(db, id)).map(({ content }) => JSON.stringify(content)).join();
  await run(db, "DELETE FROM messages WHERE thread_id = ?", [id]);
  for (const upload of new Set(written.match(/upl_\w+/g))) {
    await deleteIfUnused(db, dataDir, upload);
  }
  await run(db, "DELETE FROM chat_errors WHERE thread_id = ?", [id]);
  return (await run(db, "DELETE FROM threads WHERE id = ?", [id])) > 0;
}

type MessageRow = {
  id: string;
  parent_id: string | null;
  format: string;
  content: string;
};

export async function listMessages(db: Db, threadId: string): Promise<MessageRecord[]> {
  const rows = await all<MessageRow>(
    db,
    "SELECT id, parent_id, format, content FROM messages WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC",
    [threadId],
  );
  return rows.map((row) => ({
    id: row.id,
    parent_id: row.parent_id,
    format: row.format,
    content: JSON.parse(row.content),
  }));
}

/** Plain text of a stored message, for search. */
function messageText(content: unknown): string {
  const parts = (content as { parts?: unknown[] } | null)?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) => {
      const p = part as { type?: string; text?: string };
      return p.type === "text" && typeof p.text === "string" ? p.text : "";
    })
    .filter(Boolean)
    .join("\n")
    .slice(0, 20_000);
}

const DONE = ["output-available", "output-error", "output-denied"];
const callsOf = (content: unknown) =>
  ((content as { parts?: { toolCallId?: string; state?: string }[] } | null)?.parts ?? []).filter(
    ({ toolCallId }) => toolCallId,
  );

/** Whether a copy of a message still waits for what the stored one has the result of. */
export function isBehind(copy: unknown, stored: unknown): boolean {
  const states = new Map(callsOf(copy).map(({ toolCallId, state }) => [toolCallId, state]));
  return callsOf(stored).some(({ toolCallId, state = "" }) => {
    const copied = states.get(toolCallId);
    return DONE.includes(state) && copied !== undefined && copied !== state;
  });
}

/**
 * Inserts a message, or replaces it if the browser saves the same id again. A page that still shows
 * the question, when it was answered on another device, doesn't take the result away.
 */
export async function upsertMessage(
  db: Db,
  threadId: string,
  message: MessageRecord,
): Promise<void> {
  const stored = await one<{ content: string }>(
    db,
    "SELECT content FROM messages WHERE thread_id = ? AND id = ?",
    [threadId, message.id],
  );
  if (stored && isBehind(message.content, JSON.parse(stored.content))) return;
  const now = nowIso();
  await run(
    db,
    `INSERT INTO messages (id, thread_id, parent_id, format, content, text, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id, id) DO UPDATE SET
       parent_id = excluded.parent_id,
       format = excluded.format,
       content = excluded.content,
       text = excluded.text,
       updated_at = excluded.updated_at`,
    [
      message.id,
      threadId,
      message.parent_id,
      message.format,
      JSON.stringify(message.content),
      messageText(message.content),
      now,
      now,
    ],
  );
  await run(db, "UPDATE threads SET updated_at = ? WHERE id = ?", [now, threadId]);
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

function snippetAround(raw: string, query: string, radius = 60): string {
  // Markdown marks would show as they are, so they go.
  const text = raw.replace(/\*\*|__|`+|^#+\s*/gm, "");
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return text.slice(0, radius * 2);
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + query.length + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ")}${end < text.length ? "…" : ""}`;
}

export async function searchThreads(db: Db, query: string, limit = 20): Promise<ThreadSearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  const pattern = `%${escapeLike(q)}%`;
  const rows = await all<{
    id: string;
    title: string | null;
    updated_at: string;
    text: string | null;
  }>(
    db,
    `SELECT t.id, t.title, t.updated_at,
       (SELECT m.text FROM messages m WHERE m.thread_id = t.id AND m.text LIKE ? ESCAPE '\\' LIMIT 1) AS text
     FROM threads t
     WHERE t.title LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.text LIKE ? ESCAPE '\\')
     ORDER BY t.updated_at DESC
     LIMIT ?`,
    [pattern, pattern, pattern, limit],
  );
  return rows.map((row) => ({
    threadId: row.id,
    title: row.title,
    updatedAt: row.updated_at,
    snippet: row.text ? snippetAround(row.text, q) : (row.title ?? ""),
  }));
}
