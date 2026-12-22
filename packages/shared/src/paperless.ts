/** The Paperless-ngx server as Settings shows it. Its token never leaves the server. */
export type PaperlessRecord = { url: string; connectedAt: string };

export type PaperlessCheck = {
  ok: boolean;
  error?: string;
  documents?: number;
  checkedAt: string;
};

export type PaperlessDocument = {
  id: number;
  title: string;
  /** The document's own date, as 2026-03-01. */
  date?: string;
  correspondent?: string;
  type?: string;
  tags?: string[];
  /** The words around what was searched for. */
  excerpt?: string;
  /** Its page in Paperless. */
  url: string;
};

export type PaperlessSearchResult = {
  documents: PaperlessDocument[];
  /** How many matched, which can be more than were sent. */
  total: number;
  error?: string;
};

export type PaperlessReadResult = {
  title?: string;
  url?: string;
  text?: string;
  /** Where to go on from, when there's more. */
  next?: number;
  error?: string;
};
