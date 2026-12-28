/** What Alfred reads email for that he can get wrong. */
export const MISREAD_KINDS = ["bill", "return", "tax", "reply"] as const;
export type MisreadKind = (typeof MISREAD_KINDS)[number];

/** An email he read wrongly, kept so that he doesn't make the same mistake again. */
export type Misread = {
  id: string;
  kind: MisreadKind;
  from: string;
  subject: string;
  /** What he made of it. */
  got: string;
  /** What was wrong, in the owner's words. None: it isn't one of these at all. */
  why?: string;
};
