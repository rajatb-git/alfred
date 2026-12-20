import type { OAuthClientProvider } from "@modelcontextprotocol/client";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { loopbackHost, redirectUriFor } from "../google/oauth";
import { type McpOAuth, oauthFor, saveOAuth } from "./store";

/** Where an MCP server's sign-in page sends the browser back to. */
export const MCP_CALLBACK = "/auth/mcp/callback";

/** How long the owner has to finish on the server's sign-in page. */
export const SIGN_IN_TTL_MS = 10 * 60_000;

/**
 * Some servers only send a sign-in back to localhost; Robinhood's does. So when the browser has
 * Alfred open at localhost, as through an SSH tunnel, the sign-in comes back there.
 */
export function mcpRedirectUri(config: Config, hostHeader?: string) {
  const local = loopbackHost(hostHeader);
  return local
    ? `http://${local}${MCP_CALLBACK}`
    : redirectUriFor(config, hostHeader, MCP_CALLBACK);
}

/**
 * The MCP client library's hold on a server's sign-in: it registers Alfred with the server,
 * keeps the tokens and refreshes them, all sealed on the server's row. `pendingState` is given
 * only while the owner signs in; without it the library can refresh tokens but can't start a
 * sign-in of its own, so a background call never spoils one under way.
 */
export function oauthProvider(
  db: Db,
  serverId: string,
  redirectUrl: string,
  pendingState?: string,
) {
  let authorizationUrl: URL | undefined;
  const update = async (change: Partial<McpOAuth>) =>
    saveOAuth(db, serverId, { ...(await oauthFor(db, serverId)), ...change });

  const provider: OAuthClientProvider = {
    redirectUrl,
    clientMetadata: {
      client_name: "Alfred",
      redirect_uris: [redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    state: () => pendingState ?? "",
    async clientInformation() {
      const saved = await oauthFor(db, serverId);
      // Registered for another address, as after PUBLIC_URL changed: register again.
      return saved.redirectUrl === redirectUrl ? saved.client : undefined;
    },
    saveClientInformation: (client) => update({ client, redirectUrl }),
    tokens: async () => (await oauthFor(db, serverId)).tokens,
    saveTokens: (tokens) => update({ tokens }),
    discoveryState: async () => (await oauthFor(db, serverId)).discovery,
    saveDiscoveryState: (discovery) => update({ discovery }),
    async saveCodeVerifier(verifier) {
      if (!pendingState) return;
      await update({ pending: { state: pendingState, verifier, startedAt: Date.now() } });
    },
    codeVerifier: async () => (await oauthFor(db, serverId)).pending?.verifier ?? "",
    redirectToAuthorization(url) {
      authorizationUrl = url;
    },
    async invalidateCredentials(scope) {
      if (scope === "all") await saveOAuth(db, serverId, {});
      else if (scope === "client") await update({ client: undefined });
      else if (scope === "tokens") await update({ tokens: undefined });
      else if (scope === "verifier") await update({ pending: undefined });
      else await update({ discovery: undefined });
    },
  };
  return { provider, authorizationUrl: () => authorizationUrl };
}
