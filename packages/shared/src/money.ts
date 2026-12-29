import type { SpendingReport } from "./spending";

/** One of the owner's investment accounts, and what it did in a week. */
export type AccountWeek = {
  id: string;
  name: string;
  worth: number;
  /** How much more or less than a week ago. Missing when Alfred didn't know the account then. */
  change?: number;
  /** "Up $1,204.55 (1.9%)." */
  says: string;
};

/** A week of the owner's money: the last seven whole days, and the seven that come. */
export type MoneyWeek = {
  /** "December 20 to 26". */
  period: string;
  /** What matters of it, in finished sentences. */
  opening: string;
  /** Missing without the Portfolio Dashboard. */
  accounts?: AccountWeek[];
  /** Missing without a connected bank. */
  spending?: Pick<SpendingReport, "categories">;
  /** Missing when Alfred doesn't look for bills. */
  bills?: { id: string; payee: string; says: string; isUrgent: boolean }[];
  /** He looks for them, and hasn't been through the mail once yet. */
  isReadingBills?: boolean;
  /** What couldn't be looked at just now. */
  problems: string[];
  /** Whether it comes as a notification on Sundays. */
  isOn: boolean;
};
