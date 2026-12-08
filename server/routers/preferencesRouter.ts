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
import { getExperienceAccess } from "../experienceAccess";
import { parseAccountTheme, THEME_PREFERENCE_VALUES } from "../../shared/themePreference";
import {
  AUDIENCE_MAX_LENGTH,
  MAX_PILLARS,
  ONBOARDING_AUDIENCE_MAX_LENGTH,
  PILLAR_MAX_LENGTH,
  STYLE_LABELS,
  VOICE_LABELS,
  cleanAudience,
  normalizePillars,
  readWritingChoices,
  voiceExamplesKey,
  type StyleKey,
  type VoiceKey,
} from "../../shared/writingProfile";
import { loadWritingProfileSources, saveWritingAudience, saveWritingPillars } from "../planCoachProfile";
import {
  getVoiceExamples,
  getWritingPreferences,
  saveWritingStyle,
  saveWritingVoice,
  writesDialogV2On,
} from "../writingPreferences";

function requireWritesDialogV2(): void {
  if (!writesDialogV2On()) throw new TRPCError({ code: "FORBIDDEN", message: "Not available yet." });
}

/** Onboarding v2 items are edited only for accounts the v2 rollout covers. */
async function onOnboardingV2(user: Parameters<typeof getExperienceAccess>[0]): Promise<boolean> {
  return (await getExperienceAccess(user).catch(() => null))?.onboarding === "v2";
}

async function loadWritingProfile(user: Parameters<typeof getExperienceAccess>[0] & { id: number }, workspaceId: string | null) {
  const userId = user.id;
  const src = await loadWritingProfileSources(userId, workspaceId);
  const v2Items = src.hasActiveProfile && (await onOnboardingV2(user));
  const saved = await getWritingPreferences(userId);
  // Older saves (v1 dialog) wrote the choices into the description; read them as a fallback.
  const fromDescription = readWritingChoices(src.state?.businessDescription);
  const onboardingAudience = cleanAudience(src.onboardingAudience);
  const legacyPillars = saved?.pillars.length ? saved.pillars : fromDescription.pillars;
  return {
    niche: src.niche,
    audience: onboardingAudience ?? cleanAudience(src.state?.targetAudience),
    audienceFromOnboarding: onboardingAudience != null,
    pillars: v2Items ? normalizePillars(src.onboardingPillars) : normalizePillars(legacyPillars),
    voice: saved?.voice ?? fromDescription.voice,
    style: saved?.style ?? fromDescription.style,
    audienceMax: v2Items ? ONBOARDING_AUDIENCE_MAX_LENGTH : AUDIENCE_MAX_LENGTH,
  };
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
    const profile = await loadWritingProfile(ctx.user, ctx.workspaceId);
    return { enabled: true as const, maxPillars: MAX_PILLARS, ...profile };
  }),
  /** One AI-written opening line per voice, in the creator's niche. Cached; null when unavailable. */
  voiceExamples: protectedProcedure.query(async ({ ctx }) => {
    requireWritesDialogV2();
    const p = await loadWritingProfile(ctx.user, ctx.workspaceId);
    if (!p.niche && !p.audience && p.pillars.length === 0) return { examples: null, reason: "empty_profile" as const };
    const examples = await getVoiceExamples(ctx.user.id, {
      key: voiceExamplesKey({ niche: p.niche, audience: p.audience, pillars: p.pillars }),
      niche: p.niche,
      audience: p.audience,
      pillars: p.pillars,
    });
    return { examples, reason: examples ? null : ("unavailable" as const) };
  }),
  saveWritingVoice: protectedProcedure
    .input(z.object({ voice: z.enum(Object.keys(VOICE_LABELS) as [VoiceKey, ...VoiceKey[]]) }))
    .mutation(async ({ ctx, input }) => {
      requireWritesDialogV2();
      await saveWritingVoice(ctx.user.id, input.voice);
      return { success: true as const };
    }),
  saveWritingStyle: protectedProcedure
    .input(z.object({ style: z.enum(Object.keys(STYLE_LABELS) as [StyleKey, ...StyleKey[]]) }))
    .mutation(async ({ ctx, input }) => {
      requireWritesDialogV2();
      await saveWritingStyle(ctx.user.id, input.style);
      return { success: true as const };
    }),
  saveWritingAudience: protectedProcedure
    .input(z.object({ audience: z.string().trim().min(1).max(AUDIENCE_MAX_LENGTH) }))
    .mutation(async ({ ctx, input }) => {
      requireWritesDialogV2();
      await saveWritingAudience(ctx.user.id, ctx.workspaceId, input.audience, await onOnboardingV2(ctx.user));
      return { success: true as const };
    }),
  saveWritingPillars: protectedProcedure
    .input(z.object({ pillars: z.array(z.string().trim().min(1).max(PILLAR_MAX_LENGTH)).max(MAX_PILLARS) }))
    .mutation(async ({ ctx, input }) => {
      requireWritesDialogV2();
      await saveWritingPillars(ctx.user.id, ctx.workspaceId, input.pillars, await onOnboardingV2(ctx.user));
      return { success: true as const };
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