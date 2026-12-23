import { safeFetch } from "../web/http";
import { webOverride } from "../web/override";

const answers = new Map<string, { until: number; answer: Promise<string> }>();

/** Forgets what was kept, between tests. */
export const clearLive = () => answers.clear();

/**
 * Reads a public service, and keeps the answer for a while, however many pages ask. `keep` is in
 * seconds, and 0 asks anew. A failure is kept for a short while too, so a service that's down isn't
 * hammered.
 */
export function live(
  url: string,
  keep: number,
  headers: Record<string, string> = {},
  body?: string,
): Promise<string> {
  const asked = JSON.stringify([url, headers, body]);
  const known = answers.get(asked);
  if (known && known.until > Date.now()) return known.answer;
  const answer = (async () => {
    const page = await (webOverride().fetch ?? safeFetch)(url, {
      timeoutMs: 12_000,
      headers: { "user-agent": "Alfred/0.1 (self-hosted personal assistant)", ...headers },
      body,
    });
    if (page.status >= 400) throw new LiveError(page.status, page.body.toString("utf8"));
    return page.body.toString("utf8");
  })();
  answers.set(asked, { until: Date.now() + keep * 1000, answer });
  answer.catch(() => answers.set(asked, { until: Date.now() + Math.min(keep, 30) * 1000, answer }));
  if (answers.size > 200) answers.delete(answers.keys().next().value!);
  return answer;
}

export class LiveError extends Error {
  override name = "LiveError";
  constructor(
    readonly status: number,
    readonly said: string,
  ) {
    super(`It answered with error ${status}.`);
  }
}
