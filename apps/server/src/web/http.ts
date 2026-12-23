import { Agent, type Dispatcher, EnvHttpProxyAgent, fetch } from "undici";
import { assertPublicUrl, guardedLookup, type Lookup, SsrfError } from "./ssrf";

const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Alfred/0.1";

let dispatcher: Dispatcher | undefined;

const hasProxy = () =>
  Boolean(
    process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy,
  );

/**
 * Outgoing requests for web tools. Without a proxy, sockets resolve names through guardedLookup so
 * every connection is checked. Behind a proxy, the proxy resolves names; each URL is still checked
 * before the request.
 */
function webDispatcher(): Dispatcher {
  dispatcher ??= hasProxy()
    ? new EnvHttpProxyAgent()
    : new Agent({ connect: { lookup: guardedLookup as never }, connections: 16 });
  return dispatcher;
}

type FetchedPage = {
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
  truncated: boolean;
};

export class FetchError extends Error {
  override name = "FetchError";
}

export async function safeFetch(
  raw: string,
  options: {
    maxBytes?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    lookup?: Lookup;
    headers?: Record<string, string>;
    /** Sent with POST. */
    body?: string;
  } = {},
): Promise<FetchedPage> {
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let url = (await assertPublicUrl(raw, options.lookup)).toString();
  for (let hop = 0; hop <= 5; hop++) {
    let res: Awaited<ReturnType<typeof fetch>>;
    try {
      res = await fetch(url, {
        redirect: "manual",
        method: options.body === undefined ? "GET" : "POST",
        body: options.body,
        signal,
        dispatcher: webDispatcher(),
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5",
          "accept-language": "en;q=0.9,*;q=0.5",
          ...options.headers,
        },
      });
    } catch (error) {
      const cause = (error as { cause?: unknown }).cause;
      if (cause instanceof SsrfError) throw cause;
      if (signal.aborted) throw new FetchError("The page took too long to answer.");
      throw new FetchError("Couldn't reach that page.");
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      const next = new URL(res.headers.get("location")!, url).toString();
      url = (await assertPublicUrl(next, options.lookup)).toString();
      continue;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let truncated = false;
    if (res.body) {
      for await (const chunk of res.body) {
        const buf = Buffer.from(chunk as Uint8Array);
        size += buf.length;
        if (size > maxBytes) {
          chunks.push(buf.subarray(0, buf.length - (size - maxBytes)));
          truncated = true;
          break;
        }
        chunks.push(buf);
      }
    }
    return {
      url,
      status: res.status,
      contentType: (res.headers.get("content-type") ?? "").toLowerCase(),
      body: Buffer.concat(chunks),
      truncated,
    };
  }
  throw new FetchError("That page redirects too many times.");
}

/** For search APIs: a plain fetch through the same dispatcher, without the private-address check. */
export async function apiFetch(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  } = {},
) {
  const timeout = AbortSignal.timeout(15_000);
  return fetch(url, {
    ...init,
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    dispatcher: hasProxy() ? webDispatcher() : undefined,
    headers: { "user-agent": USER_AGENT, ...init.headers },
  });
}
