import { SPENDING_CATEGORIES, type SpendingState } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { todayIn } from "../manuals/upkeep";
import { deleteSetting, SETTING, setSetting } from "../settings/store";
import { type PlaidError, plaid, plaidKeys, savePlaidKeys } from "./plaid";
import { daysOf, forgetBank, listBanks, reportOf, setBudget } from "./store";
import { linking, startLink, syncSpending } from "./sync";
import { dismissAlert, listAlerts } from "./watch";

const keysSchema = z.object({
  clientId: z.string().trim().min(1, "Paste your Plaid client ID.").max(200),
  secret: z.string().trim().min(1, "Paste your Plaid secret.").max(200),
});
const budgetSchema = z.object({
  category: z.enum(SPENDING_CATEGORIES),
  amount: z.number().min(0).max(1_000_000),
});

async function state(db: Db, timezone: string): Promise<SpendingState> {
  const today = todayIn(timezone);
  return {
    keys: (await plaidKeys(db))?.env ?? null,
    isLinking: Boolean(linking.token),
    linkError: linking.error,
    // The tokens stay here.
    banks: (await listBanks(db)).map(({ token: _, cursor: __, ...bank }) => bank),
    month: await reportOf(db, daysOf("this_month", today)!, today),
    alerts: await listAlerts(db, today),
  };
}

export const spendingRoutes: ProtectedRoutes = (app, s) => {
  const zone = (c: { req: { query: (name: string) => string | undefined } }) =>
    safeTimezone(c.req.query("timezone"));

  app.get("/api/spending", async (c) => c.json(await state(s.db, zone(c))));

  app.put("/api/spending/keys", async (c) => {
    const parsed = keysSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Paste both keys." }, 400);
    }
    const problem = await savePlaidKeys(s.db, parsed.data.clientId, parsed.data.secret);
    if (problem) return c.json({ error: problem }, 400);
    // When a month starts for the owner, for the budgets.
    await setSetting(s.db, SETTING.spendingTimezone, zone(c));
    return c.json(await state(s.db, zone(c)));
  });

  app.delete("/api/spending/keys", async (c) => {
    if ((await listBanks(s.db)).length) {
      return c.json({ error: "Remove your banks first, so Plaid stops fetching from them." }, 400);
    }
    await deleteSetting(s.db, SETTING.plaid);
    return c.json(await state(s.db, zone(c)));
  });

  // A page of Plaid's to sign in at a bank on. With a bank's id, to sign in there again.
  app.post("/api/spending/link", async (c) => {
    const { bank: id } = (await c.req.json().catch(() => ({}))) as { bank?: string };
    const again = id ? (await listBanks(s.db)).find((bank) => bank.id === id) : undefined;
    if (id && !again) return c.json({ error: "That bank isn't connected any more." }, 404);
    try {
      return c.json({ url: await startLink(s.db, again) });
    } catch (error) {
      return c.json({ error: (error as PlaidError).message }, 400);
    }
  });

  app.post("/api/spending/sync", async (c) => {
    await syncSpending(s.db);
    return c.json(await state(s.db, zone(c)));
  });

  app.delete("/api/spending/banks/:id", async (c) => {
    const bank = (await listBanks(s.db)).find(({ id }) => id === c.req.param("id"));
    if (!bank) return c.json({ error: "That bank isn't connected any more." }, 404);
    const keys = await plaidKeys(s.db);
    try {
      if (keys) await plaid(keys, "/item/remove", { access_token: unseal(bank.token) });
    } catch (error) {
      // Gone at Plaid already is as good as removed. Anything else would leave it fetching.
      if (!["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"].includes((error as PlaidError).code)) {
        return c.json(
          {
            error: `Plaid couldn't remove it, so it's still connected: ${(error as Error).message}`,
          },
          502,
        );
      }
    }
    await forgetBank(s.db, bank.id);
    return c.json(await state(s.db, zone(c)));
  });

  app.delete("/api/spending/alerts/:id", async (c) => {
    await dismissAlert(s.db, c.req.param("id"));
    return c.json(await state(s.db, zone(c)));
  });

  app.put("/api/spending/budgets", async (c) => {
    const parsed = budgetSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Give an amount in dollars, such as 400." }, 400);
    await setBudget(s.db, parsed.data.category, parsed.data.amount);
    return c.json(await state(s.db, zone(c)));
  });
};
