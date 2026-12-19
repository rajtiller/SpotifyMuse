type Level = "debug" | "info" | "warn" | "error";

const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel = (process.env.LOG_LEVEL as Level) || "info";

function log(level: Level, scope: string, msg: string, meta?: Record<string, unknown>) {
  if (order[level] < order[minLevel]) return;
  const line = `[${new Date().toISOString()}] ${level.toUpperCase().padEnd(5)} ${scope}: ${msg}`;
  const out = meta && Object.keys(meta).length ? `${line} ${JSON.stringify(meta)}` : line;
  if (level === "error") console.error(out);
  else if (level === "warn") console.warn(out);
  else console.log(out);
}

/** Tiny structured logger: `const log = logger("scraper"); log.info("done", { rows })`. */
export function logger(scope: string) {
  return {
    debug: (m: string, meta?: Record<string, unknown>) => log("debug", scope, m, meta),
    info: (m: string, meta?: Record<string, unknown>) => log("info", scope, m, meta),
    warn: (m: string, meta?: Record<string, unknown>) => log("warn", scope, m, meta),
    error: (m: string, meta?: Record<string, unknown>) => log("error", scope, m, meta),
  };
}
