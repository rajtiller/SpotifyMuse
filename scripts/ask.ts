/** Ask questions from the terminal: npm run ask -- "Who has the most monthly listeners?" (no args: the example questions). */
import "./load-env";
import { prisma } from "@/lib/db";
import { ask } from "@/lib/query";
const qs = process.argv.slice(2).length ? process.argv.slice(2) : [
"What is the most streamed song of all time on Spotify?",
"Who has the highest daily streams right now?",
"How many streams does Blinding Lights have and how many does it get per day?",
"Which songs entered the global top 10 this week?",
"Compare the total streams of Taylor Swift and Drake",
"Top 10 songs by daily streams in the US yesterday",
"What song has spent the most days on the global daily chart?",
"Show me the biggest gainers in the last 7 days",
"Artist with the most monthly listeners right now",
];
(async () => {
  for (const q of qs) {
    const a = await ask(q);
    console.log(`Q: ${q}\n[${a.status} ${a.plan.intent}] ${a.headline}`);
    for (const d of [...a.details, ...a.assumptions]) console.log("  · " + d);
    if (a.table) console.log("  table:", a.table.rows.length, "rows; first:", JSON.stringify(a.table.rows[0]).slice(0, 200));
    console.log();
  }
  await prisma.$disconnect();
})();
