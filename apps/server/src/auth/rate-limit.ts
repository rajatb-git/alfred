/** Counts failures per key in a sliding window. */
export function createFailureLimiter({ max, windowMs }: { max: number; windowMs: number }) {
  const failures = new Map<string, number[]>();

  const recent = (key: string, now: number) => {
    const list = (failures.get(key) ?? []).filter((at) => now - at < windowMs);
    failures.set(key, list);
    return list;
  };

  return {
    /** Whether another attempt is allowed, and if not, how long until one is. */
    check(key: string, now = Date.now()): { allowed: boolean; retryAfterMs: number } {
      const list = recent(key, now);
      if (list.length < max) return { allowed: true, retryAfterMs: 0 };
      return { allowed: false, retryAfterMs: windowMs - (now - list[0]!) };
    },
    fail(key: string, now = Date.now()) {
      recent(key, now).push(now);
    },
    reset(key: string) {
      failures.delete(key);
    },
  };
}
