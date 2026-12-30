/** A bill or a subscription, as its emails tell it. */
export type BillRecord = {
  id: string;
  payee: string;
  kind: "bill" | "subscription";
  /** The last digits of the account, when there are several with one company. */
  ref?: string;
  amount?: number;
  /** As USD. */
  currency: string;
  /** The day it's due, or a subscription renews, as 2026-12-24. */
  due?: string;
  every?: "week" | "month" | "quarter" | "year";
  /** It's paid by itself, so there's nothing to do. */
  autopay?: boolean;
  /** A free trial, which starts to cost on the day it renews. */
  trial?: boolean;
  status: "due" | "paid" | "failed" | "cancelled";
  paidOn?: string;
  /** How it stood before the owner said that it's paid, for Undo. */
  beforePaid?: Pick<BillRecord, "status" | "due" | "paidOn">;
  /** How many payments the emails have told of. */
  payments: number;
  /** What a subscription cost before its price went up. */
  was?: { amount: number; until: string };
  /** A new price that's been announced. */
  next?: { amount: number; from?: string };
  /** Where its emails come from, such as example.com. */
  sender: string;
  /** Only one email has told of it so far. */
  isFirst?: boolean;
  /** Removed by the owner, and kept so that its next email doesn't bring it back. */
  hidden?: boolean;
  /** The due day the owner has been notified of. */
  told?: string;
  /** The newest email about it, to open in Gmail. */
  updatedAt: string;
  account: string;
  threadId: string;
};

/** A bill with when it's due in words, as small models count days badly. */
export type BillView = BillRecord & { says: string };

export type BillsState = {
  enabled: boolean;
  /** When the mail was last looked through, and what went wrong if it wasn't. */
  checkedAt: string | null;
  error: string | null;
  bills: BillView[];
  /** What the subscriptions come to, such as "$84.20 a month for 6 subscriptions". */
  total?: string;
};

export type BillsListResult = {
  today?: string;
  total?: string;
  bills: BillView[];
  note?: string;
  error?: string;
};

export type BillUpdateResult = { bill?: BillView; note?: string; error?: string };
