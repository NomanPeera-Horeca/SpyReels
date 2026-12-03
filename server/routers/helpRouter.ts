/**
 * Help chat (SpyReels Support), Figma page 21 approved 2026-12-02.
 *
 * Behind HELP_CHAT_MODE: off (default) | internal | all. Visitors (not
 * signed in) only get it with "all". Phone is required for signed-in people
 * and optional for visitors.
 */
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { router, publicProcedure } from "../_core/trpc";
import { isInternalUser, parseExperienceMode, readExperienceConfig } from "@shared/onboardingV2Access";
import { clientIpFromRequest, isPublicIpRateLimited } from "../publicRateLimit";
import { scrapeJobs, type User } from "../../drizzle/schema";
import {
  HELP_DAILY_LIMIT_SIGNED_IN,
  HELP_DAILY_LIMIT_VISITOR,
  askHelp,
  nextResetLabel,
  takeHelpQuestion,
  type AccountFacts,
} from "../help/helpChat";
import { HELP_MESSAGE_MAX, submitHelpRequest } from "../help/helpContact";
import { recordHelpGeneration } from "../help/helpTrace";
import { posthogDistinctIdForUser } from "../analytics/posthogServer";
import { randomUUID } from "node:crypto";

/** Is the help chat on for this person? Pure apart from env. */
export function helpChatEnabledFor(user: Pick<User, "role" | "email" | "createdAt"> | null, env: Record<string, string | undefined> = process.env): boolean {
  const mode = parseExperienceMode(env.HELP_CHAT_MODE);
  if (mode === "off") return false;
  if (mode === "all") return true;
  if (!user) return false;
  return isInternalUser({ role: user.role, email: user.email, createdAt: user.createdAt }, readExperienceConfig(env));
}

async function accountFacts(user: User): Promise<AccountFacts> {
  const { getUserSubscription, getMonthlyUsage } = await import("../stripe/stripe-service-core");
  const { PLANS } = await import("../stripe/products");
  const [sub, usage] = await Promise.all([getUserSubscription(user.id), getMonthlyUsage(user.id)]);
  const plan = PLANS[sub.plan] ?? PLANS.free;
  let recentCreators: string[] = [];
  try {
    const { getDb } = await import("../db");
    const db = await getDb();
    if (db) {
      const rows = await db.select({ handle: scrapeJobs.handle }).from(scrapeJobs).where(eq(scrapeJobs.userId, user.id)).orderBy(desc(scrapeJobs.id)).limit(15);
      recentCreators = Array.from(new Set(rows.map(r => r.handle.replace(/^@/, "")))).slice(0, 5);
    }
  } catch {
    /* optional context */
  }
  return {
    name: user.name?.trim() || null,
    planName: plan.name,
    researchesUsed: usage.scrapeCount ?? 0,
    researchesLimit: plan.limits.scrapesPerMonth,
    remakesUsed: usage.recreateCount ?? 0,
    remakesLimit: plan.limits.recreatesPerMonth,
    resetsOn: nextResetLabel(),
    recentCreators,
  };
}

const chatMessage = z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) });

export const helpRouter = router({
  status: publicProcedure.query(({ ctx }) => ({
    enabled: helpChatEnabledFor(ctx.user),
    signedIn: Boolean(ctx.user),
    dailyLimit: ctx.user ? HELP_DAILY_LIMIT_SIGNED_IN : HELP_DAILY_LIMIT_VISITOR,
    phoneRequired: Boolean(ctx.user),
    email: ctx.user?.email ?? null,
  })),

  ask: publicProcedure
    .input(
      z.object({
        messages: z.array(chatMessage).min(1).max(40),
        page: z.string().max(200).nullable(),
        /** Browser PostHog id, so a visitor's chat links to their session. */
        visitorId: z.string().max(200).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!helpChatEnabledFor(ctx.user)) throw new TRPCError({ code: "FORBIDDEN", message: "Help chat is not available." });
      const ip = clientIpFromRequest(ctx.req);
      if (!ctx.user && isPublicIpRateLimited(ip)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many requests. Please try again in a minute." });
      const key = ctx.user ? `u:${ctx.user.id}` : `ip:${ip}`;
      const limit = ctx.user ? HELP_DAILY_LIMIT_SIGNED_IN : HELP_DAILY_LIMIT_VISITOR;
      const answerId = randomUUID();
      const trace = {
        traceId: answerId,
        distinctId: ctx.user ? posthogDistinctIdForUser(ctx.user.id) : input.visitorId?.trim() || `help-visitor-${ip}`,
        signedIn: Boolean(ctx.user),
        page: input.page,
        history: input.messages,
      };
      if (!takeHelpQuestion(key, limit)) {
        recordHelpGeneration({ ...trace, planName: null, answerText: "", actions: [], suggestPerson: false, usage: null, limited: true });
        return { limited: true as const, limit, answerId, text: "", actions: [], suggestPerson: false };
      }
      const facts = ctx.user ? await accountFacts(ctx.user).catch(() => null) : null;
      try {
        const answer = await askHelp({ messages: input.messages, facts, page: input.page });
        recordHelpGeneration({ ...trace, planName: facts?.planName ?? null, answerText: answer.text, actions: answer.actions, suggestPerson: answer.suggestPerson, usage: answer.usage });
        return { limited: false as const, limit, answerId, text: answer.text, actions: answer.actions, suggestPerson: answer.suggestPerson };
      } catch (err) {
        recordHelpGeneration({ ...trace, planName: facts?.planName ?? null, answerText: "", actions: [], suggestPerson: true, usage: null, error: err instanceof Error ? err.message.slice(0, 300) : "unknown error" });
        throw err;
      }
    }),

  contact: publicProcedure
    .input(
      z.object({
        email: z.string().max(254),
        phone: z.string().max(40).nullable(),
        phoneCountry: z.string().length(2).nullable(),
        message: z.string().max(HELP_MESSAGE_MAX + 100),
        includeChat: z.boolean(),
        transcript: z.array(chatMessage).max(40).nullable(),
        appendTo: z.string().max(12).nullable(),
        forceNew: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!helpChatEnabledFor(ctx.user)) throw new TRPCError({ code: "FORBIDDEN", message: "Help chat is not available." });
      const ip = clientIpFromRequest(ctx.req);
      if (!ctx.user && isPublicIpRateLimited(ip)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many requests. Please try again in a minute." });
      let planName: string | null = null;
      if (ctx.user) {
        try {
          const { getUserSubscription } = await import("../stripe/stripe-service-core");
          const { PLANS } = await import("../stripe/products");
          planName = PLANS[(await getUserSubscription(ctx.user.id)).plan]?.name ?? null;
        } catch {
          /* optional */
        }
      }
      return submitHelpRequest({
        input: { ...input, transcript: input.includeChat ? input.transcript : null },
        person: { userId: ctx.user?.id ?? null, name: ctx.user?.name ?? null, planName },
        ip,
        phoneRequired: Boolean(ctx.user),
      });
    }),
});
