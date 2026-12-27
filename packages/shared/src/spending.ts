/** What the owner's cards were used for, brought in by Plaid. */
export const SPENDING_CATEGORIES = [
  "Groceries",
  "Dining",
  "Shopping",
  "Home",
  "Bills and utilities",
  "Gas",
  "Transport",
  "Travel",
  "Entertainment",
  "Health",
  "Personal care",
  "Services",
  "Fees",
  "Taxes and giving",
  "Loans",
  "Other",
] as const;
export type SpendingCategory = (typeof SPENDING_CATEGORIES)[number];

export type SpendingBank = {
  id: string;
  name: string;
  /** Its cards and accounts, such as "Venture, ending 4421". */
  accounts: string[];
  checkedAt: string | null;
  /** Plaid is still fetching the older transactions. */
  isFilling: boolean;
  /** The owner has to sign in at the bank again. */
  needsSignIn: boolean;
  error: string | null;
};

export type SpendingEntry = {
  id: string;
  date: string;
  /** Money spent. Below zero for a refund. */
  amount: number;
  merchant: string;
  category: SpendingCategory;
  account: string;
  pending: boolean;
};

export type SpendingReport = {
  /** The time it's about, such as "December 1 to 27". */
  period: string;
  total: number;
  /** The same days of the month or week before, when that's fair to compare with. */
  before?: { period: string; total: number };
  categories: { name: SpendingCategory; spent: number; before?: number; budget?: number }[];
  merchants: { name: string; spent: number; times: number }[];
  /** The newest ones, up to a limit; `count` says how many there are. */
  entries: SpendingEntry[];
  count: number;
  /** What it comes to, in finished sentences. */
  says: string;
  note?: string;
  error?: string;
};

export type SpendingState = {
  /** Plaid's keys are saved. "sandbox" ones only reach Plaid's pretend banks. */
  keys: "production" | "sandbox" | null;
  /** A sign-in at a bank that hasn't finished. */
  isLinking: boolean;
  linkError: string | null;
  banks: SpendingBank[];
  month: SpendingReport;
  /** What the owner may want to look into. */
  alerts: SpendingAlert[];
};

/** Something on the owner's cards that's worth a look. */
export type SpendingAlert = {
  id: string;
  kind: "double" | "subscription" | "refund";
  title: string;
  says: string;
};
export type SpendingCheck = { alerts: SpendingAlert[]; note?: string };

export type SpendingChange = { says?: string; error?: string };
