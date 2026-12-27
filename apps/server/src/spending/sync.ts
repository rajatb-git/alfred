import type { SpendingCategory } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import { type Db, one, run } from "../db/client";
import { todayIn } from "../manuals/upkeep";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { linkRequest, newBank, PlaidError, type PlaidKeys, plaid, plaidKeys } from "./plaid";
import {
  type Bank,
  daysOf,
  dollars,
  getBudgets,
  keepBank,
  listBanks,
  reportOf,
  type Spent,
} from "./store";
import { tellOfAlerts } from "./watch";

const SYNC_EVERY_MS = 3 * 60 * 60_000;
/** How often to ask after a sign-in that's under way, and while a new bank's history comes in. */
const ASK_EVERY_MS = 4_000;
const FILL_EVERY_MS = 30_000;
/** Plaid's page works for half an hour. */
const LINK_LASTS_MS = 30 * 60_000;

type PlaidTransaction = {
  transaction_id: string;
  account_id: string;
  amount: number;
  date: string;
  authorized_date?: string | null;
  name?: string | null;
  merchant_name?: string | null;
  pending?: boolean;
  personal_finance_category?: { primary?: string | null; detailed?: string | null } | null;
};
type PlaidAccount = { account_id: string; name: string; mask?: string | null };

/** Plaid's categories, as the ones the owner sees. A detailed one counts before its group. */
const CATEGORIES: Record<string, SpendingCategory> = {
  FOOD_AND_DRINK_GROCERIES: "Groceries",
  FOOD_AND_DRINK: "Dining",
  GENERAL_MERCHANDISE: "Shopping",
  HOME_IMPROVEMENT: "Home",
  RENT_AND_UTILITIES: "Bills and utilities",
  TRANSPORTATION_GAS: "Gas",
  TRANSPORTATION: "Transport",
  TRAVEL: "Travel",
  ENTERTAINMENT: "Entertainment",
  MEDICAL: "Health",
  PERSONAL_CARE: "Personal care",
  GENERAL_SERVICES: "Services",
  BANK_FEES: "Fees",
  GOVERNMENT_AND_NON_PROFIT: "Taxes and giving",
  LOAN_PAYMENTS: "Loans",
};

/** Whether money moved without being spent: paying the card itself, a transfer, or income. */
function isMove({ amount, name, personal_finance_category }: PlaidTransaction): boolean {
  const { primary = "", detailed = "" } = personal_finance_category ?? {};
  if (/^(INCOME|TRANSFER_IN|TRANSFER_OUT|LOAN_DISBURSEMENTS)$/.test(primary ?? "")) return true;
  if (detailed === "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT") return true;
  if (amount >= 0) return false;
  // On the card's side, paying it is money in, like a refund, and not always marked.
  return primary === "LOAN_PAYMENTS" || /payment|autopay|thank you/i.test(name ?? "");
}

async function keepTransaction(db: Db, bank: Bank, item: PlaidTransaction): Promise<void> {
  if (isMove(item)) {
    await run(db, "DELETE FROM spending WHERE id = ?", [item.transaction_id]);
    return;
  }
  const { primary, detailed } = item.personal_finance_category ?? {};
  const spent: Spent = {
    accountId: item.account_id,
    amount: item.amount,
    merchant: item.merchant_name || item.name || "Unknown",
    category: CATEGORIES[detailed ?? ""] ?? CATEGORIES[primary ?? ""] ?? "Other",
    pending: Boolean(item.pending),
  };
  // The day it was bought, where the bank says, rather than when it settled.
  await run(db, "INSERT OR REPLACE INTO spending (id, bank_id, date, spent) VALUES (?, ?, ?, ?)", [
    item.transaction_id,
    bank.id,
    item.authorized_date ?? item.date,
    JSON.stringify(spent),
  ]);
}

/** Brings in what changed at one bank since the last time. */
async function syncBank(db: Db, keys: PlaidKeys, bank: Bank): Promise<void> {
  type Page = {
    added: PlaidTransaction[];
    modified: PlaidTransaction[];
    removed: { transaction_id: string }[];
    accounts: PlaidAccount[];
    next_cursor: string;
    has_more: boolean;
    transactions_update_status?: string;
  };
  let next: Bank = { ...bank };
  try {
    let page: Page;
    do {
      page = await plaid<Page>(keys, "/transactions/sync", {
        access_token: unseal(bank.token),
        count: 500,
        ...(next.cursor ? { cursor: next.cursor } : {}),
      });
      for (const item of [...page.added, ...page.modified]) await keepTransaction(db, bank, item);
      for (const { transaction_id } of page.removed) {
        await run(db, "DELETE FROM spending WHERE id = ?", [transaction_id]);
      }
      for (const { account_id, name, mask } of page.accounts) {
        const called = mask ? `${name}, ending ${mask}` : name;
        await run(db, "INSERT OR REPLACE INTO spending_accounts (id, name) VALUES (?, ?)", [
          account_id,
          called,
        ]);
        if (!next.accounts.includes(called)) next.accounts = [...next.accounts, called];
      }
      next.cursor = page.next_cursor || undefined;
    } while (page.has_more);
    next = {
      ...next,
      checkedAt: new Date().toISOString(),
      isFilling: page.transactions_update_status !== "HISTORICAL_UPDATE_COMPLETE",
      needsSignIn: false,
      error: null,
    };
  } catch (problem) {
    const { code, message } = problem as PlaidError;
    // What came in twice does no harm, so it starts again from the cursor it had.
    const needsSignIn = code === "ITEM_LOGIN_REQUIRED";
    next = { ...bank, error: message, needsSignIn };
    if (needsSignIn && !bank.needsSignIn) {
      await sendPush(db, {
        title: `Sign in to ${bank.name} again`,
        body: "It stopped sharing your transactions, so your spending isn't up to date.",
        url: "/settings/spending",
        tag: `spending-${bank.id}`,
      });
    }
  }
  // It may have been removed meanwhile.
  if (await one(db, "SELECT id FROM spending_banks WHERE id = ?", [bank.id])) {
    await keepBank(db, next);
  }
}

let syncing: Promise<void> | undefined;

/** Brings in what changed at every bank. One look at a time. */
export function syncSpending(db: Db): Promise<void> {
  syncing ??= (async () => {
    const keys = await plaidKeys(db);
    if (!keys) return;
    for (const bank of await listBanks(db)) await syncBank(db, keys, bank);
    await tellOfBudgets(db);
    await tellOfAlerts(db);
  })().finally(() => {
    syncing = undefined;
  });
  return syncing;
}

/** Tells the owner when a category goes over its budget, once a month. */
async function tellOfBudgets(db: Db): Promise<void> {
  if (!Object.keys(await getBudgets(db)).length) return;
  const today = todayIn((await getSetting<string>(db, SETTING.spendingTimezone)) ?? "UTC");
  const { categories } = await reportOf(db, daysOf("this_month", today)!, today);
  const month = today.slice(0, 7);
  const told = (await getSetting<string[]>(db, SETTING.spendingTold)) ?? [];
  const over = categories.filter(
    ({ name, spent, budget }) => budget && spent > budget && !told.includes(`${month} ${name}`),
  );
  for (const { name, spent, budget } of over) {
    const { sent } = await sendPush(db, {
      title: `Over your ${name.toLowerCase()} budget`,
      body: `${dollars(spent)} so far this month, of ${dollars(budget!)}.`,
      url: "/settings/spending",
      tag: `spending-${name}`,
    });
    if (sent) told.push(`${month} ${name}`);
  }
  await setSetting(
    db,
    SETTING.spendingTold,
    told.filter((line) => line.startsWith(month)),
  );
}

/** The sign-in at a bank that's under way, if any, and what went wrong with the last. */
export const linking: { token?: string; error: string | null } = { error: null };

/** Makes a page of Plaid's to sign in at a bank on: a new one, or one that needs it again. */
export async function startLink(db: Db, again?: Bank): Promise<string> {
  const keys = await plaidKeys(db);
  if (!keys) throw new PlaidError("Add your Plaid keys first.", "NO_KEYS");
  const made = await plaid<{ link_token: string; hosted_link_url: string }>(
    keys,
    "/link/token/create",
    { ...linkRequest, ...(again ? { access_token: unseal(again.token) } : newBank) },
  );
  linking.token = made.link_token;
  linking.error = null;
  void followLink(db, keys, made.link_token, again).catch((error) => {
    console.error("[alfred] couldn't finish connecting a bank:", error);
    if (linking.token === made.link_token) linking.token = undefined;
    linking.error = (error as Error).message;
  });
  return made.hosted_link_url;
}

/** Asks Plaid how the sign-in went until it's done, whether or not the page is still open. */
async function followLink(db: Db, keys: PlaidKeys, token: string, again?: Bank): Promise<void> {
  type Session = {
    finished_at?: string | null;
    exit?: { error?: { display_message?: string | null; error_message?: string } | null } | null;
    results?: {
      item_add_results?: { public_token: string; institution?: { name?: string } | null }[];
    } | null;
  };
  const until = Date.now() + LINK_LASTS_MS;
  while (Date.now() < until && linking.token === token) {
    await new Promise((done) => setTimeout(done, ASK_EVERY_MS));
    const { link_sessions = [] } = await plaid<{ link_sessions?: Session[] }>(
      keys,
      "/link/token/get",
      { link_token: token },
    ).catch((error: PlaidError) => {
      // A moment without a connection doesn't end the sign-in.
      if (error.code === "UNREACHABLE") return { link_sessions: [] };
      throw error;
    });
    const added = link_sessions.flatMap((session) => session.results?.item_add_results ?? []);
    const ended = link_sessions.find((session) => session.finished_at);
    if (!added.length && !ended) continue;
    if (again) {
      await syncBank(db, keys, again);
    } else {
      for (const { public_token, institution } of added) {
        const { access_token, item_id } = await plaid<{ access_token: string; item_id: string }>(
          keys,
          "/item/public_token/exchange",
          { public_token },
        );
        await keepBank(db, {
          id: item_id,
          name: institution?.name ?? "Your bank",
          accounts: [],
          token: seal(access_token),
          checkedAt: null,
          isFilling: true,
          needsSignIn: false,
          error: null,
        });
      }
      const why = ended?.exit?.error;
      if (!added.length && why) linking.error = why.display_message || why.error_message || null;
    }
    linking.token = undefined;
    // The first months take Plaid a few minutes to fetch.
    for (let i = 0; i < 20; i++) {
      await syncSpending(db);
      if (!(await listBanks(db)).some((bank) => bank.isFilling && !bank.error)) return;
      await new Promise((done) => setTimeout(done, FILL_EVERY_MS));
    }
    return;
  }
  if (linking.token === token) linking.token = undefined;
}

export function startSpending(db: Db): void {
  const sync = () =>
    void syncSpending(db).catch((error) =>
      console.error("[alfred] couldn't bring in the spending:", error),
    );
  setInterval(sync, SYNC_EVERY_MS).unref();
  sync();
}
