import type { GoogleFetch } from "../google/http";

type Handler = (req: {
  method: string;
  url: URL;
  body: string;
  json: () => unknown;
  email?: string;
}) => Response | Promise<Response> | unknown;
// A handler that returns undefined passes the request on to the next matching route.

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * A stand-in for Google's OAuth and REST endpoints. Each account has a refresh token
 * `refresh-<email>` and access tokens `access-<email>-<n>`; handlers see which account called.
 */
export function createFakeGoogle() {
  const revoked = new Set<string>();
  const calls: { method: string; url: string; body: string; email?: string }[] = [];
  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [];
  let issued = 0;
  /** What the code exchange returns: the account that "signed in" and what it granted. */
  const signIn = {
    email: "owner@example.com",
    name: "Owner",
    scope:
      "openid email profile https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/contacts.readonly",
    refreshToken: true as boolean,
  };

  const emailForAccess = (header?: string) => /^Bearer access-(.+)-\d+$/.exec(header ?? "")?.[1];

  const fetcher: GoogleFetch = async (raw, init) => {
    const url = new URL(raw);
    const method = init.method ?? "GET";
    const body = init.body ?? "";
    const email = emailForAccess(init.headers?.authorization);
    calls.push({ method, url: raw, body, email });

    if (url.href === "https://oauth2.googleapis.com/token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code") {
        if (form.get("code") !== "good-code") return jsonResponse(400, { error: "invalid_grant" });
        return jsonResponse(200, {
          access_token: `access-${signIn.email}-${++issued}`,
          expires_in: 3599,
          token_type: "Bearer",
          scope: signIn.scope,
          ...(signIn.refreshToken ? { refresh_token: `refresh-${signIn.email}` } : {}),
        });
      }
      const token = form.get("refresh_token") ?? "";
      if (revoked.has(token) || !token.startsWith("refresh-")) {
        return jsonResponse(400, {
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        });
      }
      return jsonResponse(200, {
        access_token: `access-${token.slice("refresh-".length)}-${++issued}`,
        expires_in: 3599,
        token_type: "Bearer",
      });
    }
    if (url.href === "https://oauth2.googleapis.com/revoke") {
      revoked.add(new URLSearchParams(body).get("token") ?? "");
      return new Response(null, { status: 200 });
    }
    if (url.href === "https://openidconnect.googleapis.com/v1/userinfo") {
      return jsonResponse(200, {
        email: signIn.email,
        name: signIn.name,
        picture: "https://example.com/a.png",
      });
    }
    if (!email) return jsonResponse(401, { error: { code: 401, message: "Invalid Credentials" } });
    for (const route of routes) {
      if (route.method !== method || !route.pattern.test(url.pathname)) continue;
      const result = await route.handler({
        method,
        url,
        body,
        json: () => JSON.parse(body),
        email,
      });
      if (result === undefined) continue;
      return result instanceof Response ? result : jsonResponse(200, result);
    }
    return jsonResponse(404, {
      error: { code: 404, message: `No fake for ${method} ${url.pathname}` },
    });
  };

  return {
    fetcher,
    calls,
    signIn,
    /** Withdraws an account's refresh token, as when the owner removes access at Google. */
    revoke: (email: string) => revoked.add(`refresh-${email}`),
    revoked,
    on(method: string, pattern: RegExp, handler: Handler) {
      routes.unshift({ method, pattern, handler });
    },
    json: jsonResponse,
  };
}

export type FakeGoogle = ReturnType<typeof createFakeGoogle>;
