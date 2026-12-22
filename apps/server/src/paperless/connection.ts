import type { PaperlessCheck, PaperlessRecord } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { deleteSetting, getSetting, SETTING, setSetting } from "../settings/store";

/** The Paperless-ngx server as saved in settings. The token is sealed. */
export type SavedPaperless = { url: string; token: string; connectedAt: string };

export class PaperlessError extends Error {
  override name = "PaperlessError";
}

type PaperlessFetch = (url: string, init: RequestInit) => Promise<Response>;
const realFetch: PaperlessFetch = (url, init) => fetch(url, init);
let paperlessFetch = realFetch;

/** Tests and fake mode answer Paperless in-process; null restores the network. */
export function setPaperlessFetch(next: PaperlessFetch | null): void {
  paperlessFetch = next ?? realFetch;
}

export function getPaperless(db: Db): Promise<SavedPaperless | undefined> {
  return getSetting<SavedPaperless>(db, SETTING.paperless);
}

export function paperlessRecord({ url, connectedAt }: SavedPaperless): PaperlessRecord {
  return { url, connectedAt };
}

/** Reads from Paperless's API. Alfred never changes anything there, so there's no other method. */
export async function readPaperless<T>(
  paperless: SavedPaperless,
  path: string,
  signal?: AbortSignal,
): Promise<T> {
  const { host } = new URL(paperless.url);
  const timeout = AbortSignal.timeout(20_000);
  let response: Response;
  try {
    response = await paperlessFetch(`${paperless.url}/api${path}`, {
      headers: { authorization: `Token ${unseal(paperless.token)}`, accept: "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      // Following one would drop the token, and look like a wrong token.
      redirect: "manual",
    });
  } catch (error) {
    if (signal?.aborted) throw new PaperlessError("Stopped.");
    if (timeout.aborted) throw new PaperlessError(`Paperless at ${host} didn't answer in time.`);
    const cause = String((error as { cause?: { code?: string } }).cause?.code ?? "");
    if (/CERT|SIGNATURE/.test(cause)) {
      throw new PaperlessError(
        `${host} has a certificate Alfred doesn't trust. Use its http:// address on your network, or give it a trusted certificate.`,
      );
    }
    throw new PaperlessError(
      `Alfred couldn't reach Paperless at ${host}. Check the address and that it's running.`,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new PaperlessError(
      "Paperless turned the token down. Copy it again from My Profile in Paperless.",
    );
  }
  const location = response.headers.get("location");
  if (location) {
    const { origin } = new URL(location, paperless.url);
    throw new PaperlessError(`${host} sends Alfred on to ${origin}. Use that address instead.`);
  }
  if (response.status === 404) throw new PaperlessError("Paperless has nothing there.");
  if (!response.ok) throw new PaperlessError(`Paperless answered with error ${response.status}.`);
  try {
    return (await response.json()) as T;
  } catch {
    throw new PaperlessError(`Something answered at ${host}, but it isn't Paperless.`);
  }
}

/** Checks that the token works, for Settings. */
export async function testPaperless(paperless: SavedPaperless): Promise<PaperlessCheck> {
  const checkedAt = new Date().toISOString();
  try {
    const { count } = await readPaperless<{ count: number }>(paperless, "/documents/?page_size=1");
    return { ok: true, documents: count, checkedAt };
  } catch (error) {
    return { ok: false, error: (error as Error).message, checkedAt };
  }
}

/** Saves the connection once it works. */
export async function savePaperless(
  db: Db,
  input: { url: string; token?: string },
): Promise<{ paperless: SavedPaperless; status: PaperlessCheck }> {
  const current = await getPaperless(db);
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    throw new PaperlessError("That isn't a web address. Start it with http:// or https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PaperlessError("Use an http:// or https:// address.");
  }
  const token = input.token ? seal(input.token) : current?.token;
  if (!token) throw new PaperlessError("Paste the API token from My Profile in Paperless.");
  const paperless: SavedPaperless = {
    // People paste the page they have open, such as .../dashboard.
    url: url.origin,
    token,
    connectedAt: current?.connectedAt ?? new Date().toISOString(),
  };
  const status = await testPaperless(paperless);
  if (!status.ok) throw new PaperlessError(status.error ?? "Paperless didn't answer.");
  await setSetting(db, SETTING.paperless, paperless);
  return { paperless, status };
}

export function removePaperless(db: Db): Promise<void> {
  return deleteSetting(db, SETTING.paperless);
}
