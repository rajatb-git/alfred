import type { GoogleAccountRecord } from "@alfred/shared";
import { isICloud } from "../icloud/imap";
import { sendPush } from "../push/push";
import { services } from "../services";
import {
  GoogleAccountError,
  listAccounts,
  refreshTokenFor,
  resolveAccount,
  setAccountStatus,
} from "./accounts";
import { googleFetch } from "./http";
import { GoogleReconnectError, refreshAccessToken } from "./oauth";

export class GoogleApiError extends Error {
  override name = "GoogleApiError";
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
  ) {
    super(message);
  }
}

const accessTokens = new Map<string, { token: string; expiresAt: number }>();

/** Forgets cached access tokens (after a disconnect, or between tests). */
export function clearAccessTokens(accountId?: string): void {
  if (accountId) accessTokens.delete(accountId);
  else accessTokens.clear();
}

async function accessToken(account: GoogleAccountRecord, force = false): Promise<string> {
  const cached = accessTokens.get(account.id);
  if (!force && cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const { config, db } = services();
  if (!config.googleClientId || !config.googleClientSecret) {
    throw new GoogleAccountError("Google isn't set up: add the client ID and secret in Settings.");
  }
  try {
    const fresh = await refreshAccessToken(
      config,
      await refreshTokenFor(db, account.id),
      account.email,
    );
    accessTokens.set(account.id, { token: fresh.accessToken, expiresAt: fresh.expiresAt });
    if (account.status !== "ok") await setAccountStatus(db, account.id, "ok");
    return fresh.accessToken;
  } catch (error) {
    const isNews =
      error instanceof GoogleReconnectError &&
      (await setAccountStatus(db, account.id, "needs_reconnect"));
    if (isNews) {
      // Trips, packages and bills would go quiet without a word.
      await sendPush(db, {
        title: "Google needs you to sign in again",
        body: `I can't read ${account.email} until you reconnect it, so I may miss flights, bills and packages.`,
        url: "/settings/accounts",
        tag: `google-${account.id}`,
      });
    }
    throw error;
  }
}

type Query = Record<string, string | number | boolean | string[] | undefined>;

function withQuery(url: string, query?: Query): string {
  if (!query) return url;
  const u = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const v of value) u.searchParams.append(key, v);
    else u.searchParams.set(key, String(value));
  }
  return u.toString();
}

async function failure(res: Response, account: GoogleAccountRecord): Promise<GoogleApiError> {
  let message = "";
  let reason: string | undefined;
  try {
    const body = (await res.json()) as {
      error?: { message?: string; errors?: { reason?: string }[]; status?: string };
    };
    message = body.error?.message ?? "";
    reason = body.error?.errors?.[0]?.reason ?? body.error?.status;
  } catch {
    // Not JSON: the status says enough.
  }
  if (res.status === 403 && /insufficient|scope|permission/i.test(`${reason} ${message}`)) {
    return new GoogleApiError(
      `Alfred doesn't have permission for that on ${account.email}. Reconnect it in Settings to grant access.`,
      403,
      reason,
    );
  }
  if (res.status === 404) return new GoogleApiError("Google couldn't find that.", 404, reason);
  if (res.status === 429 || res.status >= 500) {
    return new GoogleApiError(
      "Google is busy right now. Try again in a moment.",
      res.status,
      reason,
    );
  }
  return new GoogleApiError(message || `Google answered ${res.status}.`, res.status, reason);
}

export type RequestOptions = {
  query?: Query;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, for uploads. */
  raw?: { contentType: string; data: string };
  /** Answer with the bytes of a file, as a Buffer, rather than JSON. */
  bytes?: boolean;
  signal?: AbortSignal;
};

export type GoogleClient = {
  account: GoogleAccountRecord;
  /** Calls a Google REST API as this account; JSON in, JSON out. */
  request<T>(method: string, url: string, options?: RequestOptions): Promise<T>;
};

function clientFor(account: GoogleAccountRecord): GoogleClient {
  return {
    account,
    async request<T>(method: string, url: string, options: RequestOptions = {}): Promise<T> {
      const target = withQuery(url, options.query);
      const send = async (token: string) =>
        googleFetch(target, {
          method,
          signal: options.signal,
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/json",
            ...(options.raw
              ? { "content-type": options.raw.contentType }
              : options.body !== undefined
                ? { "content-type": "application/json" }
                : {}),
          },
          body:
            options.raw?.data ??
            (options.body !== undefined ? JSON.stringify(options.body) : undefined),
        });
      let res = await send(await accessToken(account));
      if (res.status === 401) res = await send(await accessToken(account, true));
      if (!res.ok) throw await failure(res, account);
      if (res.status === 204) return undefined as T;
      if (options.bytes) return Buffer.from(await res.arrayBuffer()) as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    },
  };
}

/** A client for the account a tool names (id, email or label), or the default account. */
export async function getGoogleClient(accountRef?: string): Promise<GoogleClient> {
  // It would otherwise send from Gmail what was meant to come from iCloud.
  if (await isICloud(services().db, accountRef)) {
    throw new GoogleAccountError(
      "Alfred can only read iCloud Mail. To write, use a Gmail account, or the owner does it in Mail.",
    );
  }
  return clientFor(await resolveAccount(services().db, accountRef));
}

/** Clients for every connected account, for searches that run across all of them. */
export async function allGoogleClients(): Promise<GoogleClient[]> {
  return (await listAccounts(services().db)).map(clientFor);
}

/** Text Alfred can say when a Google call fails. */
export function googleErrorMessage(error: unknown): string {
  if (
    error instanceof GoogleApiError ||
    error instanceof GoogleAccountError ||
    error instanceof GoogleReconnectError
  ) {
    return error.message;
  }
  if (error instanceof Error && error.name === "AbortError") return "That was stopped.";
  return error instanceof Error ? error.message : String(error);
}
