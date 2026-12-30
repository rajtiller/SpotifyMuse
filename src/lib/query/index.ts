import { prisma } from "@/lib/db";
import { LRU } from "@/lib/cache";
import { logger } from "@/lib/logger";
import { executePlan } from "./execute";
import { llmAvailable, parseWithClaude } from "./llm-parser";
import { sanitizePlan, type QueryPlan, type TurnContext } from "./plan";
import { detectNth, parseWithRules } from "./rule-parser";
import type { Answer } from "./types";

const log = logger("ask");
const answerCache = new LRU<Answer>(500, 10 * 60 * 1000);
const planCache = new LRU<QueryPlan>(1000, 60 * 60 * 1000);

/** Changes whenever a scrape stores new data, so cached answers never outlive the data. */
async function dataVersion(): Promise<string> {
  const last = await prisma.scrapeRun.findFirst({ where: { status: "ok" }, orderBy: { finishedAt: "desc" }, select: { id: true } });
  return String(last?.id ?? 0);
}

export async function parseQuestion(question: string, context: TurnContext[]): Promise<{ plan: QueryPlan; parser: Answer["parser"] }> {
  const key = `${question.trim().toLowerCase()}|${JSON.stringify(context.slice(-3).map((c) => c.plan))}`;
  const cached = planCache.get(key);
  if (cached) return { plan: cached, parser: llmAvailable() ? "claude" : "rules" };
  if (llmAvailable()) {
    try {
      const plan = await parseWithClaude(question, context);
      // Never answer "the 10th" with #1 because the parser overlooked the place.
      const nth = detectNth(question)?.nth;
      if (nth != null && nth > 1) plan.nth = nth;
      planCache.set(key, plan);
      return { plan, parser: "claude" };
    } catch (e) {
      log.warn("Claude parsing failed; using rule-based parser", { error: (e as Error).message });
    }
  }
  const plan = parseWithRules(question, context);
  planCache.set(key, plan);
  return { plan, parser: "rules" };
}

/** Answer a question. Pass `presetPlan` to skip parsing (used by the compare page). */
export async function ask(question: string, context: TurnContext[] = [], presetPlan?: QueryPlan): Promise<Answer> {
  const started = Date.now();
  const version = await dataVersion();
  const cacheKey = `${version}|${question.trim().toLowerCase()}|${JSON.stringify(context.slice(-3).map((c) => c.plan))}|${presetPlan ? JSON.stringify(presetPlan) : ""}`;
  const hit = answerCache.get(cacheKey);
  if (hit) return { ...hit, cached: true, tookMs: Date.now() - started };

  const { plan, parser } = presetPlan
    ? { plan: sanitizePlan(presetPlan), parser: "rules" as const }
    : await parseQuestion(question, context);
  const result = await executePlan(plan);
  const answer: Answer = { question, plan, parser, ...result, tookMs: Date.now() - started };
  if (answer.status !== "error") answerCache.set(cacheKey, answer);
  log.info("answered", { question, intent: plan.intent, parser, status: answer.status, ms: answer.tookMs });
  return answer;
}

export function clearAnswerCache() {
  answerCache.clear();
}
