import type { GoogleStatus } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { randomToken } from "../lib/ids";
import { listAccounts, removeAccount, saveAccount, updateAccount } from "./accounts";
import { clearAccessTokens } from "./client";
import { consentOverride } from "./consent-override";
import {
  buildAuthUrl,
  exchangeCode,
  fetchProfile,
  GoogleOAuthError,
  loopbackHost,
  pkcePair,
  redirectProblem,
  redirectUriFor,
  revokeToken,
  STATE_TTL_MS,
  tunnelRedirectUriFor,
} from "./oauth";

const patchSchema = z.object({
  label: z.string().max(40).nullable().optional(),
  isDefault: z.boolean().optional(),
});

const settingsUrl = (params: Record<string, string>) =>
  `/settings/accounts?${new URLSearchParams(params).toString()}`;

export const googleRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/google/status", (c) => {
    const problem = redirectProblem(s.config.publicUrl);
    const host = c.req.header("host");
    const status: GoogleStatus = {
      configured: Boolean(s.config.googleClientId && s.config.googleClientSecret),
      redirectUri: redirectUriFor(s.config, host),
      tunnelRedirectUri: tunnelRedirectUriFor(s.config),
      viaTunnel: loopbackHost(host) !== undefined,
      lanWarning: problem !== null,
      redirectProblem: problem,
      publicUrl: s.config.publicUrl,
      port: s.config.port,
    };
    return c.json(status);
  });

  app.get("/api/google/connect", async (c) => {
    if (!s.config.googleClientId || !s.config.googleClientSecret) {
      return c.json(
        {
          error:
            "Add a Google client ID and secret first (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).",
        },
        400,
      );
    }
    const reconnect = c.req.query("account");
    // Settings names the account by its email; an id works too.
    const account = reconnect
      ? (await listAccounts(s.db)).find((a) => a.id === reconnect || a.email === reconnect)
      : undefined;
    const state = randomToken(24);
    const { verifier, challenge } = pkcePair();
    const redirectUri = redirectUriFor(s.config, c.req.header("host"));
    await s.db.batch(
      [
        { sql: "DELETE FROM oauth_states WHERE created_at < ?", args: [Date.now() - STATE_TTL_MS] },
        {
          sql: "INSERT INTO oauth_states (state, code_verifier, redirect_uri, created_at) VALUES (?, ?, ?, ?)",
          args: [state, verifier, redirectUri, Date.now()],
        },
      ],
      "write",
    );
    const keep = c.req.query("keep") === "1";
    const url =
      consentOverride()?.({ state, redirectUri, loginHint: account?.email, keep }) ??
      buildAuthUrl({
        clientId: s.config.googleClientId,
        redirectUri,
        state,
        codeChallenge: challenge,
        loginHint: account?.email,
        keep,
      });
    return c.json({ url });
  });

  // Behind the session guard: only the signed-in owner can finish connecting an account.
  app.get("/auth/google/callback", async (c) => {
    const { code, state, error } = c.req.query();
    if (error) {
      return c.redirect(
        settingsUrl({
          error:
            error === "access_denied" ? "Google sign-in was cancelled." : `Google said: ${error}`,
        }),
      );
    }
    if (!state || !code)
      return c.redirect(settingsUrl({ error: "Google sent an incomplete answer." }));
    const found = await s.db.execute({
      sql: "DELETE FROM oauth_states WHERE state = ? RETURNING code_verifier, redirect_uri, created_at",
      args: [state],
    });
    const row = found.rows[0] as unknown as
      | { code_verifier: string; redirect_uri: string; created_at: number }
      | undefined;
    if (!row || Date.now() - Number(row.created_at) > STATE_TTL_MS) {
      return c.redirect(
        settingsUrl({ error: "That sign-in link has expired. Connect the account again." }),
      );
    }
    try {
      const tokens = await exchangeCode(s.config, {
        code,
        codeVerifier: row.code_verifier,
        redirectUri: row.redirect_uri,
      });
      const profile = await fetchProfile(tokens.access_token);
      const account = await saveAccount(s.db, {
        ...profile,
        scopes: (tokens.scope ?? "").split(" ").filter(Boolean),
        refreshToken: tokens.refresh_token,
      });
      clearAccessTokens(account.id);
      return c.redirect(settingsUrl({ connected: account.email }));
    } catch (failure) {
      const message =
        failure instanceof GoogleOAuthError || failure instanceof Error
          ? failure.message
          : "Connecting the account failed.";
      return c.redirect(settingsUrl({ error: message }));
    }
  });

  app.get("/api/google/accounts", async (c) => c.json(await listAccounts(s.db)));

  app.patch("/api/google/accounts/:id", async (c) => {
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "Send a label (up to 40 characters) or isDefault." }, 400);
    const account = await updateAccount(s.db, c.req.param("id"), parsed.data);
    return account ? c.json(account) : c.json({ error: "No such account." }, 404);
  });

  app.delete("/api/google/accounts/:id", async (c) => {
    const id = c.req.param("id");
    const token = await removeAccount(s.db, id);
    if (token === undefined) return c.json({ error: "No such account." }, 404);
    clearAccessTokens(id);
    if (token) await revokeToken(token);
    return c.body(null, 204);
  });
};
