import { apiFetch } from "../web/http";

export type GoogleFetch = (
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<Response>;

// undici's Response is the same object as the global one; only its type declarations differ.
const real: GoogleFetch = (url, init) => apiFetch(url, init) as unknown as Promise<Response>;

let impl: GoogleFetch = real;

/** Tests swap Google's HTTP for a fake; null restores the real one. */
export function setGoogleFetch(fetcher: GoogleFetch | null): void {
  impl = fetcher ?? real;
}

export const googleFetch: GoogleFetch = (url, init) => impl(url, init);
