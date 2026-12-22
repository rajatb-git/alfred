import type { safeFetch } from "./http";
import type { readPage } from "./read-page";
import type { webSearch } from "./search";

/** Stand-ins for the network, set only in fake mode so the research UI can be driven offline. */
export type WebOverride = {
  search?: typeof webSearch;
  read?: typeof readPage;
  fetch?: typeof safeFetch;
};

let current: WebOverride = {};

export function setWebOverride(override: WebOverride): void {
  current = override;
}

export function webOverride(): WebOverride {
  return current;
}
