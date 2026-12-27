import { addDays, isoDate, localParts } from "../lib/zoned-time";
import { setPlaidFetch } from "../spending/plaid";

type Item = { name: string; mask: string; transactions: object[]; signedOut?: boolean };

/** A purchase as Plaid gives it. Money spent is above zero, a refund or a payment below. */
export const purchase = (
  id: string,
  date: string,
  amount: number,
  merchant: string,
  detailed: string,
  more: object = {},
) => ({
  transaction_id: id,
  account_id: "acc-1",
  amount,
  date,
  name: `SQ *${merchant.toUpperCase()}`,
  merchant_name: merchant,
  pending: false,
  personal_finance_category: {
    primary:
      /^(FOOD_AND_DRINK|GENERAL_MERCHANDISE|LOAN_PAYMENTS|TRANSFER_IN|TRANSPORTATION|INCOME)/.exec(
        detailed,
      )?.[0] ?? "OTHER",
    detailed,
  },
  ...more,
});

/** A stand-in for Plaid: its keys, hosted sign-in, and transactions that come a page at a time. */
export function createFakePlaid(
  options: { env?: "production" | "sandbox"; history?: object[] } = {},
) {
  const env = options.env ?? "production";
  const items = new Map<string, Item>();
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  /** How the next sign-in ends. */
  const signIn = { done: true, gaveUp: false };
  let made = 0;

  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    const { hostname, pathname } = new URL(url);
    const body = JSON.parse(String(init.body)) as Record<string, string | number | undefined>;
    calls.push({ path: pathname, body });
    const refuse = (code: string, message: string) =>
      Response.json({ error_code: code, error_message: message }, { status: 400 });
    if (!hostname.startsWith(env) || body.secret !== "good-secret") {
      return refuse("INVALID_API_KEYS", "invalid client_id or secret provided");
    }
    const item = items.get(String(body.access_token));
    if (pathname === "/link/token/create") {
      return Response.json({
        link_token: `link-${++made}${body.access_token ? "-again" : ""}`,
        hosted_link_url: `https://secure.plaid.example/hl/${made}`,
      });
    }
    if (pathname === "/link/token/get") {
      if (!signIn.done) return Response.json({ link_sessions: [{ finished_at: null }] });
      const finished_at = new Date().toISOString();
      if (signIn.gaveUp) return Response.json({ link_sessions: [{ finished_at, exit: {} }] });
      if (String(body.link_token).endsWith("-again")) {
        for (const known of items.values()) known.signedOut = false;
        return Response.json({ link_sessions: [{ finished_at }] });
      }
      const added = { public_token: "public-1", institution: { name: "Capital One" } };
      return Response.json({
        link_sessions: [{ finished_at, results: { item_add_results: [added] } }],
      });
    }
    if (pathname === "/item/public_token/exchange") {
      const id = `item-${items.size + 1}`;
      items.set(`access-${id}`, {
        name: "Venture",
        mask: "4421",
        transactions: [...(options.history ?? [])],
      });
      return Response.json({ access_token: `access-${id}`, item_id: id });
    }
    if (!item) return refuse("ITEM_NOT_FOUND", "the Item you requested cannot be found");
    if (pathname === "/item/remove") {
      items.delete(String(body.access_token));
      return Response.json({});
    }
    if (item.signedOut) {
      return refuse("ITEM_LOGIN_REQUIRED", "the login details of this item have changed");
    }
    // Three at a time, so that reading every page is tried too.
    const from = Number(body.cursor ?? 0);
    const page = item.transactions.slice(from, from + 3) as { removed?: string }[];
    return Response.json({
      accounts: [{ account_id: "acc-1", name: item.name, mask: item.mask }],
      added: page.filter((entry) => !entry.removed),
      modified: [],
      removed: page.flatMap(({ removed }) => (removed ? [{ transaction_id: removed }] : [])),
      next_cursor: String(from + page.length),
      has_more: from + page.length < item.transactions.length,
      transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
    });
  };
  return { fetcher, items, calls, signIn };
}

/** Fake mode's Plaid: any sign-in works at once, and the card has a little on it. */
export function installFakePlaid(): void {
  const today = localParts(Date.now(), process.env.FAKE_TIMEZONE || "Europe/London");
  const on = (days: number) => isoDate(addDays(today, days));
  const first = `${on(0).slice(0, 7)}-01`;
  const history = [
    purchase("t1", first, 84.2, "Fernhill Market", "FOOD_AND_DRINK_GROCERIES"),
    purchase("t2", first, 46.5, "Casa Verde", "FOOD_AND_DRINK_RESTAURANT"),
    purchase("t3", on(0), 5.75, "Slow Drip", "FOOD_AND_DRINK_COFFEE", { pending: true }),
    purchase("t4", on(-45), 62, "Casa Verde", "FOOD_AND_DRINK_RESTAURANT"),
    purchase("t6", first, 32, "Fernhill Radio Shop", "GENERAL_MERCHANDISE_OTHER"),
    purchase("t7", first, 32, "Fernhill Radio Shop", "GENERAL_MERCHANDISE_OTHER"),
    purchase("t5", on(-1), -500, "Payment thank you", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
  ];
  setPlaidFetch(createFakePlaid({ history }).fetcher);
}
