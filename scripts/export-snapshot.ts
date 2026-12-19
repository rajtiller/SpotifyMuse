/** Write the current database to prisma/seed/snapshot.json.gz (used by `npm run db:seed` on fresh installs). */
import "./load-env";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { prisma } from "@/lib/db";
import { exportSnapshot } from "@/lib/snapshot";

async function main() {
  const snap = await exportSnapshot(prisma);
  const dir = path.join(process.cwd(), "prisma", "seed");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "snapshot.json.gz");
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(snap), { level: 9 }));
  console.log(`Wrote ${file} (${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
}

main().finally(() => prisma.$disconnect());
