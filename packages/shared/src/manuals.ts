export type UpkeepUnit = "day" | "week" | "month" | "year";

/** A task that comes round for a product, such as descaling every 3 months. */
export type UpkeepRecord = {
  id: string;
  task: string;
  every: number;
  unit: UpkeepUnit;
  /** The day it's next due, as 2026-12-24. */
  due: string;
  lastDone?: string;
};

/** A task a manual asks for, for the owner to take up or not. */
export type UpkeepSuggestion = Pick<UpkeepRecord, "task" | "every" | "unit"> & { page?: number };

/** Something the owner has, usually with its manual. */
export type ManualRecord = {
  id: string;
  /** What it is, such as "Espresso machine". */
  product: string;
  /** Make and model, such as "Breville BES500". */
  model: string;
  /** The manual, kept as an upload. */
  uploadId?: string;
  pages?: number;
  sourceUrl?: string;
  /** Both as 2026-12-24. */
  boughtOn?: string;
  warrantyUntil?: string;
  upkeep: UpkeepRecord[];
  createdAt: string;
};

export type ManualSaveResult = {
  manual?: ManualRecord;
  /** What the manual says to do regularly. */
  suggestions?: UpkeepSuggestion[];
  /** Set when the manual never mentions the model, so it may be the wrong one. */
  warning?: string;
  /** Manuals linked from the page, when the address wasn't a manual itself. */
  pdfs?: { url: string; title: string }[];
  /** Pages that may have it but refuse programs, for the owner to open in their browser. */
  blocked?: { url: string; title: string }[];
  error?: string;
};

export type ManualFindResult = {
  pages: { manual: string; uploadId: string; page?: number; text: string }[];
  error?: string;
};

export type ManualListResult = { products: ManualRecord[]; today: string };

export type UpkeepResult = { product?: string; upkeep?: UpkeepRecord; error?: string };
