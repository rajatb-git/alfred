import type { HomeAssistantRecord, HomeAssistantStatus } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { deleteSetting, getSetting, SETTING, setSetting } from "../settings/store";

/** Home Assistant as saved in settings. The token is sealed. */
export type SavedHome = { name: string; url: string; token: string; connectedAt: string };

export class HomeError extends Error {
  override name = "HomeError";
}

export type HomeFetch = (url: string, init?: RequestInit) => Promise<Response>;

const realFetch: HomeFetch = (url, init) => fetch(url, init);
let homeFetch = realFetch;

/**
 * Tests and fake mode answer Home Assistant in-process; null restores the network. Home
 * Assistant usually lives on the LAN, so this is a plain fetch with no proxy or address checks.
 */
export function setHomeFetch(next: HomeFetch | null): void {
  homeFetch = next ?? realFetch;
}

export function getHome(db: Db): Promise<SavedHome | undefined> {
  return getSetting<SavedHome>(db, SETTING.homeAssistant);
}

export function homeRecord(home: SavedHome): HomeAssistantRecord {
  return { name: home.name, url: home.url, connectedAt: home.connectedAt };
}

/** The address people copy from the browser, such as .../lovelace/0, as Alfred calls it. */
export function homeAddress(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HomeError("That isn't a web address. Start it with http:// or https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HomeError("Use an http:// or https:// address.");
  }
  if (url.username || url.password) {
    throw new HomeError("Leave the username and password out of the address; use the token.");
  }
  return url.origin;
}

/** Saves the address, name or token; the token can stay as it was once one is saved. */
/**
 * Saves the connection and says how Home Assistant answered. A change that doesn't work never
 * replaces a connection that does: that one is kept, and the change is refused with the reason.
 */
export async function saveHome(
  db: Db,
  input: { url: string; token?: string; name?: string },
): Promise<{ home: SavedHome; status: HomeAssistantStatus }> {
  const current = await getHome(db);
  const token = input.token?.trim();
  if (!token && !current) {
    throw new HomeError("Paste a long-lived access token from your Home Assistant profile.");
  }
  const home: SavedHome = {
    name: input.name?.trim() || current?.name || "Home",
    url: homeAddress(input.url),
    token: token ? seal(token) : current!.token,
    connectedAt: current?.connectedAt ?? new Date().toISOString(),
  };
  const status = await testHome(home);
  if (!status.ok && current && (await testHome(current)).ok) {
    throw new HomeError(`${status.error} Alfred kept the connection that works.`);
  }
  await setSetting(db, SETTING.homeAssistant, home);
  return { home, status };
}

export function removeHome(db: Db): Promise<void> {
  return deleteSetting(db, SETTING.homeAssistant);
}

/** Every message and code in an error and its causes, for matching. */
function chainOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 8; depth++) {
    const e = current as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown };
    if (typeof e.name === "string") parts.push(e.name);
    if (typeof e.message === "string") parts.push(e.message);
    if (typeof e.code === "string") parts.push(e.code);
    current = e.cause;
  }
  return parts.join(" | ");
}

/**
 * Calls Home Assistant's REST API and returns its answer. A refusal or a network problem
 * becomes a HomeError in words the owner can act on.
 */
export async function callHome(
  home: SavedHome,
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<Response> {
  const host = new URL(home.url).host;
  const timeout = AbortSignal.timeout(20_000);
  let response: Response;
  try {
    response = await homeFetch(`${home.url}${path}`, {
      method: options.method ?? "GET",
      headers: {
        authorization: `Bearer ${unseal(home.token)}`,
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
  } catch (error) {
    const chain = chainOf(error);
    if (options.signal?.aborted) throw new HomeError("Stopped.");
    if (/TimeoutError|timed? ?out/i.test(chain)) {
      throw new HomeError(`Home Assistant at ${host} didn't answer in time.`);
    }
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(chain)) {
      throw new HomeError(
        `Alfred can't find ${host}. Check the address, or use the IP address instead of the name.`,
      );
    }
    if (/certificate|self[- ]signed|SSL|TLS/i.test(chain)) {
      throw new HomeError(
        `${host} has a certificate Alfred doesn't trust. Use its http:// address on your network, or give it a trusted certificate.`,
      );
    }
    throw new HomeError(
      `Alfred couldn't reach Home Assistant at ${host}. Check the address and that it's running.`,
    );
  }
  if (response.ok) return response;

  const text = await response.text().catch(() => "");
  let said = text.trim().slice(0, 300);
  try {
    said = String((JSON.parse(text) as { message?: unknown }).message ?? said);
  } catch {
    // Not JSON: keep the text.
  }
  if (response.status === 401) {
    throw new HomeError(
      "Home Assistant turned the token down. Make a new long-lived access token in your Home Assistant profile and paste it in Settings.",
    );
  }
  if (response.status === 403) {
    throw new HomeError(
      "Home Assistant refused. This needs a token from a Home Assistant administrator.",
    );
  }
  throw new HomeError(`Home Assistant said: ${said || `error ${response.status}`}`);
}

/** Checks the token works and says what Alfred found, for Settings. */
export async function testHome(home: SavedHome): Promise<HomeAssistantStatus> {
  const checkedAt = new Date().toISOString();
  try {
    const config = (await (await callHome(home, "/api/config")).json()) as {
      location_name?: string;
      version?: string;
    };
    const states = (await (await callHome(home, "/api/states")).json()) as unknown[];
    return {
      ok: true,
      locationName: config.location_name,
      version: config.version,
      entities: states.length,
      checkedAt,
    };
  } catch (error) {
    return { ok: false, error: (error as Error).message, checkedAt };
  }
}
