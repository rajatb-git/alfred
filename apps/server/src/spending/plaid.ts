import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { getSetting, SETTING, setSetting } from "../settings/store";

export type PlaidKeys = { clientId: string; secret: string; env: "production" | "sandbox" };
type PlaidFetch = (url: string, init: RequestInit) => Promise<Response>;

let plaidFetch: PlaidFetch = (url, init) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });

/** Lets tests stand in for Plaid. */
export function setPlaidFetch(next: PlaidFetch | null): void {
  plaidFetch =
    next ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }));
}

export class PlaidError extends Error {
  override name = "PlaidError";
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

export async function plaidKeys(db: Db): Promise<PlaidKeys | undefined> {
  const saved = await getSetting<PlaidKeys>(db, SETTING.plaid);
  return saved && { ...saved, secret: unseal(saved.secret) };
}

/** Calls one of Plaid's routes. Every one is a POST with the keys in its body. */
export async function plaid<T>(keys: PlaidKeys, path: string, body: object): Promise<T> {
  let response: Response;
  try {
    response = await plaidFetch(`https://${keys.env}.plaid.com${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: keys.clientId, secret: keys.secret, ...body }),
    });
  } catch {
    throw new PlaidError("Plaid couldn't be reached. Try again in a moment.", "UNREACHABLE");
  }
  const answer = (await response.json().catch(() => ({}))) as {
    error_code?: string;
    error_message?: string;
    display_message?: string | null;
  };
  if (!response.ok) {
    throw new PlaidError(
      answer.display_message || answer.error_message || `Plaid answered ${response.status}.`,
      answer.error_code ?? "UNKNOWN",
    );
  }
  return answer as T;
}

/** What Alfred asks of a bank: its transactions, and nothing that can move money. */
export const linkRequest = {
  client_name: "Alfred",
  language: "en",
  country_codes: ["US"],
  user: { client_user_id: "owner" },
  // Without this there's no page of Plaid's to sign in on. It's asked how it went, so Plaid never
  // has to reach this server.
  hosted_link: {},
};
export const newBank = { products: ["transactions"], transactions: { days_requested: 730 } };

/** Saves the keys once they work. Gives back what's wrong with them, if anything. */
export async function savePlaidKeys(
  db: Db,
  clientId: string,
  secret: string,
): Promise<string | undefined> {
  let problem: PlaidError | undefined;
  // Each has a secret of its own, and only the right one takes it.
  for (const env of ["production", "sandbox"] as const) {
    try {
      await plaid({ clientId, secret, env }, "/link/token/create", { ...linkRequest, ...newBank });
      await setSetting(db, SETTING.plaid, { clientId, secret: seal(secret), env });
      return undefined;
    } catch (error) {
      const found = error as PlaidError;
      // Refused for another reason than the keys says more than the other one's "wrong keys".
      if (!problem || problem.code === "INVALID_API_KEYS") problem = found;
    }
  }
  return problem?.code === "INVALID_API_KEYS"
    ? "Plaid turned the keys down. Copy the client ID and the Production secret again, from Keys in the Plaid dashboard."
    : `Plaid said: ${problem?.message}`;
}
