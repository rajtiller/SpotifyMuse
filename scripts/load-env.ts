/**
 * Loads .env.local and .env into process.env for command-line scripts (Next.js
 * does this itself for the web app). Variables already set in the shell win.
 * Within the files, a later line overrides an earlier one, as in dotenv and the
 * Prisma CLI, so a leftover duplicate line can't silently take effect.
 */
import fs from "node:fs";

const preset = new Set(Object.keys(process.env));
for (const file of [".env", ".env.local"]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || preset.has(m[1])) continue;
    let value = m[2];
    const quoted = value.match(/^(["'])(.*)\1$/);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, "");
    process.env[m[1]] = value;
  }
}
