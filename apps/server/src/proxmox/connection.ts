import { X509Certificate } from "node:crypto";
import https from "node:https";
import { isIP } from "node:net";
import tls from "node:tls";
import type { ProxmoxCheck, ProxmoxRecord } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { deleteSetting, getSetting, SETTING, setSetting } from "../settings/store";

/** The Proxmox server as saved in settings. The secret is sealed. */
export type SavedProxmox = {
  url: string;
  tokenId: string;
  secret: string;
  /** The only certificate to trust, as PEM. Missing when it had a publicly trusted one. */
  certificate?: string;
  connectedAt: string;
};

export class ProxmoxError extends Error {
  override name = "ProxmoxError";
}

type RequestInput = {
  method: string;
  headers: Record<string, string>;
  body?: string;
  certificate?: string;
  signal: AbortSignal;
};

/** How Alfred reaches Proxmox; tests and fake mode answer in-process instead. */
export type ProxmoxNetwork = {
  request: (url: string, input: RequestInput) => Promise<Response>;
  /** The certificate at an address, as PEM, or undefined when it's one any browser trusts. */
  readCertificate: (url: string) => Promise<string | undefined>;
};

const realNetwork: ProxmoxNetwork = {
  // Node's fetch can't be told to trust one certificate, so this uses https.
  request: (url, { certificate, body, ...input }) =>
    new Promise((resolve, reject) => {
      const trustOnlyThisOne = certificate && {
        ca: certificate,
        allowPartialTrustChain: true,
        // The certificate itself is the identity, whatever name or address it's reached at.
        checkServerIdentity: (_host: string, shown: tls.PeerCertificate) =>
          shown.fingerprint256 === new X509Certificate(certificate).fingerprint256
            ? undefined
            : new Error("certificate changed"),
      };
      const request = https.request(
        url,
        { ...input, ...trustOnlyThisOne, agent: false },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("error", reject);
          response.on("end", () =>
            resolve(
              new Response(Buffer.concat(chunks), {
                status: response.statusCode,
                statusText: response.statusMessage,
              }),
            ),
          );
        },
      );
      request.on("error", reject);
      request.end(body);
    }),

  readCertificate: (address) =>
    new Promise((resolve, reject) => {
      const url = new URL(address);
      const host = url.hostname.replace(/^\[|\]$/g, "");
      const socket = tls.connect({
        host,
        port: Number(url.port || 443),
        servername: isIP(host) ? undefined : host,
        // Only looks at the certificate; nothing is sent.
        rejectUnauthorized: false,
        timeout: 10_000,
      });
      socket.on("secureConnect", () => {
        const pem = socket.getPeerX509Certificate()?.toString();
        resolve(socket.authorized ? undefined : pem);
        socket.destroy();
      });
      socket.on("timeout", () => socket.destroy(new Error("timed out")));
      socket.on("error", reject);
    }),
};
let network = realNetwork;

export function setProxmoxNetwork(next: ProxmoxNetwork | null): void {
  network = next ?? realNetwork;
}

export function getProxmox(db: Db): Promise<SavedProxmox | undefined> {
  return getSetting<SavedProxmox>(db, SETTING.proxmox);
}

export function proxmoxRecord({ url, tokenId, connectedAt }: SavedProxmox): ProxmoxRecord {
  return { url, tokenId, connectedAt };
}

/** The address as Alfred calls it. A bare name or IP address gets https and Proxmox's port. */
export function proxmoxAddress(raw: string): string {
  const typed = raw.trim();
  const bare = !typed.includes("://");
  let url: URL;
  try {
    url = new URL(bare ? `https://${typed}` : typed);
  } catch {
    throw new ProxmoxError("That isn't an address. It looks like https://192.168.1.10:8006.");
  }
  if (url.protocol !== "https:") {
    throw new ProxmoxError("Proxmox only answers over https://. Start the address with that.");
  }
  if (url.username || url.password) {
    throw new ProxmoxError("Leave the username and password out of the address; use the token.");
  }
  if (bare && !url.port) url.port = "8006";
  return url.origin;
}

/** A network problem, in words the owner can act on. */
function unreachable(error: unknown, url: string): ProxmoxError {
  const { name = "", message = "", code = "" } = error as Error & { code?: string };
  const said = `${name} ${code} ${message}`;
  const { host } = new URL(url);
  if (/TimeoutError|ETIMEDOUT|timed out/.test(said)) {
    return new ProxmoxError(`Proxmox at ${host} didn't answer in time.`);
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(said)) {
    return new ProxmoxError(`Alfred can't find ${host}. Check the address, or use its IP address.`);
  }
  if (/certificate|CERT|LEAF_SIGNATURE/i.test(said)) {
    return new ProxmoxError(
      `The certificate at ${host} isn't the one Alfred trusts. If Proxmox renewed it, save the connection again in Settings, Connections, to trust the new one.`,
    );
  }
  return new ProxmoxError(
    `Alfred couldn't reach Proxmox at ${host}. Check the address, which usually ends in :8006, and that it's running.`,
  );
}

/** Calls Proxmox's API and returns the `data` in its answer. */
export async function callProxmox<T>(
  proxmox: SavedProxmox,
  path: string,
  options: { method?: "GET" | "POST"; body?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<T> {
  const timeout = AbortSignal.timeout(20_000);
  const body = options.method === "POST" ? new URLSearchParams(options.body).toString() : undefined;
  let response: Response;
  try {
    response = await network.request(`${proxmox.url}/api2/json${path}`, {
      method: options.method ?? "GET",
      headers: {
        authorization: `PVEAPIToken=${proxmox.tokenId}=${unseal(proxmox.secret)}`,
        ...(body === undefined
          ? {}
          : {
              "content-type": "application/x-www-form-urlencoded",
              "content-length": String(Buffer.byteLength(body)),
            }),
      },
      body,
      certificate: proxmox.certificate,
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
  } catch (error) {
    if (options.signal?.aborted) throw new ProxmoxError("Stopped.");
    // An abort only says that it was aborted; the reason is on the signal.
    throw unreachable(timeout.aborted ? timeout.reason : error, proxmox.url);
  }
  const answer = (await response.json().catch(() => null)) as {
    data?: T;
    message?: string;
    errors?: Record<string, string>;
  } | null;
  if (response.ok && answer) return answer.data as T;
  if (response.ok) {
    throw new ProxmoxError(
      `Something answered at ${new URL(proxmox.url).host}, but it isn't Proxmox. Check the address, which usually ends in :8006.`,
    );
  }
  if (response.status === 401) {
    throw new ProxmoxError("Proxmox turned the token down. Check the token ID and the secret.");
  }
  // Older versions put the reason in the status line, newer ones in the message.
  const reason = [answer?.message?.trim() || response.statusText];
  for (const [field, problem] of Object.entries(answer?.errors ?? {})) {
    reason.push(`${field}: ${problem.trim()}`);
  }
  const said = reason.filter(Boolean).join(" ") || `error ${response.status}`;
  if (response.status === 403) {
    throw new ProxmoxError(
      `The token isn't allowed to do that. Proxmox said: ${said} The setup guide lists the permissions Alfred needs.`,
    );
  }
  throw new ProxmoxError(`Proxmox said: ${said}`);
}

/** Checks that the token works and can see something, for Settings. */
export async function testProxmox(proxmox: SavedProxmox): Promise<ProxmoxCheck> {
  const checkedAt = new Date().toISOString();
  try {
    const { version } = await callProxmox<{ version: string }>(proxmox, "/version");
    const seen = await callProxmox<{ type: string; template?: number }[]>(
      proxmox,
      "/cluster/resources",
    );
    // Every Proxmox has storage, so seeing none means the token has no permissions.
    if (!seen.some((item) => item.type === "storage")) {
      throw new ProxmoxError(
        "The token works, but it isn't allowed to see anything. The setup guide lists the permissions Alfred needs.",
      );
    }
    const guests = seen.filter((x) => (x.type === "lxc" || x.type === "qemu") && !x.template);
    return { ok: true, version, guests: guests.length, checkedAt };
  } catch (error) {
    return { ok: false, error: (error as Error).message, checkedAt };
  }
}

/** Saves the connection once it works, trusting the certificate Proxmox shows right now. */
export async function saveProxmox(
  db: Db,
  input: { url: string; tokenId: string; secret?: string },
): Promise<{ proxmox: SavedProxmox; status: ProxmoxCheck }> {
  const current = await getProxmox(db);
  const url = proxmoxAddress(input.url);
  const secret = input.secret ? seal(input.secret) : current?.secret;
  if (!secret) throw new ProxmoxError("Paste the token's secret.");
  const certificate = await network.readCertificate(url).catch((error) => {
    throw unreachable(error, url);
  });
  const proxmox: SavedProxmox = {
    url,
    tokenId: input.tokenId,
    secret,
    certificate,
    connectedAt: current?.connectedAt ?? new Date().toISOString(),
  };
  const status = await testProxmox(proxmox);
  if (!status.ok) throw new ProxmoxError(status.error ?? "Proxmox didn't answer.");
  await setSetting(db, SETTING.proxmox, proxmox);
  return { proxmox, status };
}

export function removeProxmox(db: Db): Promise<void> {
  return deleteSetting(db, SETTING.proxmox);
}
