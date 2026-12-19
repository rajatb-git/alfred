import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { KEEP_SCOPE } from "@alfred/shared";
import type { Config } from "../config";
import { googleFetch } from "./http";

export const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

/** The least that covers Alfred's Gmail, Calendar and Tasks tools. */
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/tasks",
];

export const STATE_TTL_MS = 10 * 60 * 1000;

export class GoogleReconnectError extends Error {
  override name = "GoogleReconnectError";
  constructor(readonly email: string) {
    super(`Google stopped accepting Alfred's access to ${email}. Reconnect it in Settings.`);
  }
}

export class GoogleOAuthError extends Error {
  override name = "GoogleOAuthError";
}

const CALLBACK = "/auth/google/callback";

/** The localhost address a browser used, as `localhost:4111`, or undefined for any other address. */
export function loopbackHost(hostHeader: string | undefined): string | undefined {
  if (!hostHeader) return undefined;
  try {
    const url = new URL(`http://${hostHeader}`);
    return LOOPBACK.has(url.hostname.toLowerCase()) ? url.host : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where Google should send the browser back to. PUBLIC_URL's callback when Google accepts it;
 * when it won't (a LAN address) and the browser came in at localhost, as through an SSH
 * tunnel, the localhost callback instead.
 */
export function redirectUriFor(config: Config, hostHeader?: string): string {
  const tunnel = redirectProblem(config.publicUrl) ? loopbackHost(hostHeader) : undefined;
  return tunnel ? `http://${tunnel}${CALLBACK}` : `${config.publicUrl}${CALLBACK}`;
}

export const tunnelRedirectUriFor = (config: Config) =>
  `http://localhost:${config.port}${CALLBACK}`;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const PRIVATE_SUFFIX = /\.(lan|local|home|internal|intranet|localdomain|home\.arpa)$/;

/**
 * Why Google would refuse to send its sign-in back to this address, if it would. Google only
 * redirects to localhost or to a public domain name over HTTPS.
 */
export function redirectProblem(publicUrl: string): "ip" | "http" | "private-name" | null {
  const url = new URL(publicUrl);
  const host = url.hostname.toLowerCase();
  if (LOOPBACK.has(host)) return null;
  if (isIP(host.replace(/^\[|\]$/g, ""))) return "ip";
  if (!host.includes(".") || PRIVATE_SUFFIX.test(host)) return "private-name";
  if (url.protocol !== "https:") return "http";
  return null;
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  loginHint?: string;
  /**
   * Asks for Keep as well. Keep is asked for only when the owner turns it on for an account:
   * Google's Keep API is meant for Workspace accounts and may refuse personal ones, and that
   * mustn't stop Gmail connecting.
   */
  keep?: boolean;
}): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: [...GOOGLE_SCOPES, ...(input.keep ? [KEEP_SCOPE] : [])].join(" "),
    access_type: "offline",
    // Consent every time, so Google always sends a refresh token.
    prompt: "consent",
    include_granted_scopes: "true",
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    ...(input.loginHint ? { login_hint: input.loginHint } : {}),
  }).toString();
  return url.toString();
}

export type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
  id_token?: string;
};

async function postForm(url: string, form: Record<string, string>): Promise<Response> {
  return googleFetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
}

async function errorCode(res: Response): Promise<{ error?: string; description?: string }> {
  try {
    const body = (await res.json()) as { error?: string; error_description?: string };
    return { error: body.error, description: body.error_description };
  } catch {
    return {};
  }
}

export async function exchangeCode(
  config: Config,
  input: { code: string; codeVerifier: string; redirectUri: string },
): Promise<TokenResponse> {
  const res = await postForm(TOKEN_URL, {
    code: input.code,
    client_id: config.googleClientId ?? "",
    client_secret: config.googleClientSecret ?? "",
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
    code_verifier: input.codeVerifier,
  });
  if (!res.ok) {
    const { error, description } = await errorCode(res);
    throw new GoogleOAuthError(
      error === "invalid_client"
        ? "Google didn't accept the client ID and secret. Check them in Alfred's settings."
        : `Google refused the sign-in (${description ?? error ?? res.status}).`,
    );
  }
  return (await res.json()) as TokenResponse;
}

/** A fresh access token. Throws GoogleReconnectError when Google has withdrawn the refresh token. */
export async function refreshAccessToken(
  config: Config,
  refreshToken: string,
  email: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const res = await postForm(TOKEN_URL, {
    refresh_token: refreshToken,
    client_id: config.googleClientId ?? "",
    client_secret: config.googleClientSecret ?? "",
    grant_type: "refresh_token",
  });
  if (!res.ok) {
    const { error } = await errorCode(res);
    if (error === "invalid_grant" || error === "unauthorized_client") {
      throw new GoogleReconnectError(email);
    }
    throw new GoogleOAuthError(`Google didn't renew access to ${email} (${error ?? res.status}).`);
  }
  const body = (await res.json()) as TokenResponse;
  return { accessToken: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
}

export type GoogleProfile = { email: string; name?: string; picture?: string };

export async function fetchProfile(accessToken: string): Promise<GoogleProfile> {
  const res = await googleFetch(USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new GoogleOAuthError("Google didn't say which account signed in.");
  const body = (await res.json()) as { email?: string; name?: string; picture?: string };
  if (!body.email) throw new GoogleOAuthError("Google didn't share the account's email address.");
  return { email: body.email.toLowerCase(), name: body.name, picture: body.picture };
}

/** Best effort: Alfred forgets the token either way. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await postForm(REVOKE_URL, { token });
  } catch {
    // Unreachable Google is no reason to keep a disconnected account.
  }
}
