import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import {
  getDb,
  getOnboardingState,
  getUserPreferences,
  updateUserPersonalization,
  upsertUserPreferences,
} from "../db";
import { discoverySearches, users, type User } from "../../drizzle/schema";
import { inferOnboardingSlugsFromDescription } from "../../shared/onboardingDescription";
import { mergeInferredNicheSlugs } from "../../shared/primaryNiche";
import { protectedProcedure, router } from "../_core/trpc";
import { parseAccountTheme, THEME_PREFERENCE_VALUES } from "../../shared/themePreference";
import { cleanAudience, readWritingChoices } from "../../shared/writingProfile";
import { resolvePrimaryNicheSlug } from "../../shared/primaryNiche";
import { formatReelTaxonomyLabel } from "../../shared/reelNiches";
import { loadCoachPersonalization } from "../personalization/coachProfileLoader";
import { loadActiveNichePayload } from "../personalization/activeNiche";

/**
 * WRITES_DIALOG_V2=on (default off): "How SpyReels writes" (Figma page 25)
 * shows the person's real niche, audience and pillars in the app's light/dark
 * theme instead of the restaurant sample, and Save never writes sample text.
 */
export function writesDialogV2On(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.WRITES_DIALOG_V2 ?? "").trim().toLowerCase() === "on";
}

export const preferencesRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => {
    const prefs = await getUserPreferences(ctx.user.id);
    return prefs
      ? { timezone: prefs.timezone, theme: parseAccountTheme(prefs.theme) }
      : { timezone: "America/Chicago", theme: null };
  }),
  latestDiscoveryBusinessDescription: protectedProcedure.query(
    async ({ ctx }) => {
      const db = await getDb();
      if (!db) return null;

      const rows = await db
        .select({
          businessDescription: discoverySearches.businessDescription,
        })
        .from(discoverySearches)
        .where(eq(discoverySearches.userId, ctx.user.id))
        .orderBy(desc(discoverySearches.createdAt))
        .limit(1);

      const text = rows[0]?.businessDescription?.trim();
      return text && text.length > 0 ? text : null;
    }
  ),
  update: protectedProcedure
    .input(
      z
        .object({
          timezone: z.string().min(1).max(64).optional(),
          theme: z.enum(THEME_PREFERENCE_VALUES).optional(),
        })
        .refine(v => v.timezone !== undefined || v.theme !== undefined, {
          message: "Nothing to update",
        })
    )
    .mutation(async ({ ctx, input }) => {
      await upsertUserPreferences(ctx.user.id, {
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.theme !== undefined ? { theme: input.theme } : {}),
      });
      return { success: true };
    }),
  /** What "How SpyReels writes" shows. { enabled: false } keeps the old dialog. */
  writingProfile: protectedProcedure.query(async ({ ctx }) => {
    if (!writesDialogV2On()) return { enabled: false as const };
    const state = await getOnboardingState(ctx.user.id);
    const legacy = {
      selectedNicheSlugs: state?.selectedNicheSlugs ?? [],
      businessDescription: state?.businessDescription ?? null,
      targetAudience: state?.targetAudience ?? null,
      onboardingCompletedAt: state?.onboardingCompletedAt ?? null,
      onboardingSkippedAt: state?.onboardingSkippedAt ?? null,
    };
    const personal = ctx.workspaceId
      ? await loadCoachPersonalization(ctx.user.id, ctx.workspaceId, legacy)
      : null;
    const stored = await loadActiveNichePayload(ctx.user.id).catch(() => null);
    const legacyNiche = state
      ? formatReelTaxonomyLabel(
          resolvePrimaryNicheSlug({
            businessDescription: state.businessDescription,
            targetAudience: state.targetAudience,
            selectedNicheSlugs: state.selectedNicheSlugs ?? [],
          })
        )
      : null;
    const niche =
      (personal?.resolution.sources.niche !== "default" ? personal?.resolution.profile.niche : null)?.trim() ||
      stored?.label?.trim() ||
      legacyNiche ||
      null;
    const onboardingAudience =
      personal && ["confirmed", "user_entered"].includes(personal.resolution.sources.targetAudience)
        ? cleanAudience(personal.resolution.profile.targetAudience)
        : null;
    const choices = readWritingChoices(state?.businessDescription);
    const onboardingPillars = personal?.pillars ?? [];
    return {
      enabled: true as const,
      niche,
      audience: onboardingAudience ?? cleanAudience(state?.targetAudience),
      audienceFromOnboarding: onboardingAudience != null,
      pillars: onboardingPillars.length ? onboardingPillars : choices.pillars,
      pillarsFromOnboarding: onboardingPillars.length > 0,
      description: state?.businessDescription ?? null,
      voice: choices.voice,
      style: choices.style,
    };
  }),
  updateProfile: protectedProcedure
    .input(
      z.object({
        businessDescription: z.string().max(1000).nullable().optional(),
        targetAudience: z.string().max(1000).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const normalize = (
        value: string | null | undefined
      ): string | null | undefined => {
        if (value === undefined) return undefined;
        if (value === null) return null;
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
      };

      const patch: Partial<Pick<User, "businessDescription" | "targetAudience">> =
        {};
      const businessDescription = normalize(input.businessDescription);
      const targetAudience = normalize(input.targetAudience);
      if (businessDescription !== undefined) {
        patch.businessDescription = businessDescription;
      }
      if (targetAudience !== undefined) {
        patch.targetAudience = targetAudience;
      }
      if (Object.keys(patch).length === 0) {
        return { success: true as const };
      }

      await updateUserPersonalization(ctx.user.id, patch);

      const state = await getOnboardingState(ctx.user.id);
      const nextBusiness =
        businessDescription !== undefined
          ? businessDescription
          : state?.businessDescription?.trim() ?? null;
      const nextAudience =
        targetAudience !== undefined
          ? targetAudience
          : state?.targetAudience?.trim() ?? null;

      if (nextBusiness) {
        const combined = [nextBusiness, nextAudience].filter(Boolean).join(" ");
        const inferred = inferOnboardingSlugsFromDescription(combined);
        const existing = state?.selectedNicheSlugs ?? [];
        const merged = mergeInferredNicheSlugs(inferred, existing);
        const changed =
          merged.length !== existing.length ||
          merged.some((slug, index) => slug !== existing[index]);
        if (changed && merged.length > 0) {
          const db = await getDb();
          if (!db) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Database unavailable",
            });
          }
          await db
            .update(users)
            .set({ selectedNicheSlugs: merged })
            .where(eq(users.id, ctx.user.id));
        }
      }

      return { success: true as const };
    }),
});