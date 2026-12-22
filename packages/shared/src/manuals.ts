/** The manual of something the owner has. */
export type ManualRecord = {
  id: string;
  /** What it is, such as "Espresso machine". */
  product: string;
  /** Make and model, such as "Breville BES500". */
  model: string;
  /** The file, kept as an upload. */
  uploadId: string;
  pages?: number;
  sourceUrl?: string;
  createdAt: string;
};

export type ManualSaveResult = {
  manual?: ManualRecord;
  /** Set when the manual never mentions the model, so it may be the wrong one. */
  warning?: string;
  /** Manuals linked from the page, when the address wasn't a manual itself. */
  pdfs?: { url: string; title: string }[];
  error?: string;
};

export type ManualFindResult = {
  pages: { manual: string; uploadId: string; page?: number; text: string }[];
  error?: string;
};
