/** Fixed-window rate limiter per key (IP). In-memory: per server instance. */
const windows = new Map<string, { start: number; count: number }>();

export function rateLimit(key: string, limit = Number(process.env.RATE_LIMIT_PER_MINUTE ?? 30), windowMs = 60_000) {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) {
      for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
    }
    return { ok: true, remaining: limit - 1, resetMs: windowMs };
  }
  w.count++;
  return { ok: w.count <= limit, remaining: Math.max(0, limit - w.count), resetMs: windowMs - (now - w.start) };
}
