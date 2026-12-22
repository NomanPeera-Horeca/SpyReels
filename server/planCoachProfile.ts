import { TRPCError } from "@trpc/server";
import { scriptWithoutProfileOn } from "@shared/funnelFixFlags";
import { resolveContentCategory } from "@shared/personalization/contentTaxonomy";
import { resolvePrimaryNicheSlug } from "@shared/primaryNiche";
import { formatReelTaxonomyLabel } from "@shared/reelNiches";
import { loadActiveNichePayload } from "./personalization/activeNiche";
import { coachBrandDescription, loadCoachPersonalization } from "./personalization/coachProfileLoader";
import { addItem, editItem, removeItem } from "./personalization/onboarding/onboardingService";
import { getDb, getOnboardingState, updateUserPersonalization } from "./db";
import { getWritingPreferences, loadWritingVoiceLine, saveLegacyWritingPillars, writesDialogV2On } from "./writingPreferences";
import { ONBOARDING_AUDIENCE_MAX_LENGTH, normalizePillars, planPillarChanges, withWritingVoice } from "../shared/writingProfile";

export type CreatorCoachProfile = {
  niche: string;
  nicheSlug: string;
  targetAudience: string;
  brandDescription: string | null;
};

/**
 * The profile every writer uses (coach, studio, carousels, remakes). With
 * WRITES_DIALOG_V2=on, the voice and Reel style the creator saved in "How
 * SpyReels writes" are added to the brand description, so every script follows
 * them. Pillars saved there are added only for accounts without onboarding v2
 * pillars (the v2 path already includes the confirmed ones).
 */
export async function getCreatorCoachProfile(
  userId: number,
  opts: { confirmedProfile?: boolean; workspaceId?: string } = {}
): Promise<CreatorCoachProfile> {
  const { fromConfirmed, ...profile } = await getCreatorCoachProfileBase(userId, opts);
  if (!writesDialogV2On()) return profile;
  const line = await loadWritingVoiceLine(userId, { includeStyle: true, includePillars: !fromConfirmed });
  return { ...profile, brandDescription: withWritingVoice(profile.brandDescription, line) };
}

async function getCreatorCoachProfileBase(
  userId: number,
  opts: {
    /**
     * Agent / 30-Day Plan: use the creator's confirmed profile (niche,
     * audiences, goal, pillars) through coachProfileResolver. Other callers
     * keep the old fields exactly as before.
     */
    confirmedProfile?: boolean;
    workspaceId?: string;
  } = {}
): Promise<CreatorCoachProfile & { fromConfirmed: boolean }> {
  const state = await getOnboardingState(userId);
  if (!state) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "User profile not found.",
    });
  }

  if (opts.confirmedProfile && opts.workspaceId) {
    const personal = await loadCoachPersonalization(userId, opts.workspaceId, {
      selectedNicheSlugs: state.selectedNicheSlugs ?? [],
      businessDescription: state.businessDescription ?? null,
      targetAudience: state.targetAudience ?? null,
      onboardingCompletedAt: state.onboardingCompletedAt ?? null,
      onboardingSkippedAt: state.onboardingSkippedAt ?? null,
    });
    if (personal && !personal.resolution.hasEnoughToPlan && !scriptWithoutProfileOn()) {
      throw profileIncomplete();
    }
    // Not enough confirmed profile (switch on): fall through to the defaults below.
    if (personal?.resolution.hasEnoughToPlan) {
      const p = personal.resolution.profile;
      // Keep the taxonomy slug exactly as before (audience research and pools key on it).
      const stored = await loadActiveNichePayload(userId);
      const legacySlug = resolvePrimaryNicheSlug({
        businessDescription: state.businessDescription,
        targetAudience: state.targetAudience,
        selectedNicheSlugs: state.selectedNicheSlugs ?? [],
      });
      return {
        niche: p.niche,
        nicheSlug: resolveContentCategory(stored?.categoryLabel)?.slug ?? legacySlug,
        targetAudience: p.targetAudience,
        brandDescription: coachBrandDescription(p.brandDescription, personal.goals, personal.pillars),
        fromConfirmed: personal.pillars.length > 0,
      };
    }
  }

  const slugs = state.selectedNicheSlugs ?? [];
  const nicheSlug = resolvePrimaryNicheSlug({
    businessDescription: state.businessDescription,
    targetAudience: state.targetAudience,
    selectedNicheSlugs: slugs,
  });
  const niche = formatReelTaxonomyLabel(nicheSlug);
  const targetAudience = state.targetAudience?.trim() || "General audience";
  const brandDescription = state.businessDescription?.trim() || null;

  // SCRIPT_WITHOUT_PROFILE: someone who arrived from a free tool and never saw
  // onboarding gets a script from the defaults above instead of a dead end.
  if (
    !brandDescription &&
    !state.onboardingCompletedAt &&
    !state.onboardingSkippedAt &&
    !scriptWithoutProfileOn()
  ) {
    throw profileIncomplete();
  }

  const stored = await loadActiveNichePayload(userId);
  const specific = stored?.label?.trim();
  if (!specific) return { niche, nicheSlug, targetAudience, brandDescription, fromConfirmed: false };
  const category = resolveContentCategory(stored?.categoryLabel);
  return {
    niche: specific,
    nicheSlug: category?.slug ?? nicheSlug,
    targetAudience,
    brandDescription,
    fromConfirmed: false,
  };
}

function profileIncomplete(): TRPCError {
  return new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "Complete your profile in Settings before using the content plan or AI Coach.",
  });
}

/**
 * For "How SpyReels writes" (preferences.writingProfile): the same reviewed
 * read as the Agent above (signed-in member's active profile in this
 * workspace), plus the stored niche label. Never throws.
 */
export async function loadWritingProfileSources(userId: number, workspaceId: string | null) {
  const state = await getOnboardingState(userId);
  const legacy = {
    selectedNicheSlugs: state?.selectedNicheSlugs ?? [],
    businessDescription: state?.businessDescription ?? null,
    targetAudience: state?.targetAudience ?? null,
    onboardingCompletedAt: state?.onboardingCompletedAt ?? null,
    onboardingSkippedAt: state?.onboardingSkippedAt ?? null,
  };
  const personal = workspaceId ? await loadCoachPersonalization(userId, workspaceId, legacy) : null;
  const stored = await loadActiveNichePayload(userId).catch(() => undefined);
  const legacyNiche = state
    ? formatReelTaxonomyLabel(
        resolvePrimaryNicheSlug({
          businessDescription: state.businessDescription,
          targetAudience: state.targetAudience,
          selectedNicheSlugs: state.selectedNicheSlugs ?? [],
        })
      )
    : null;
  const confirmed = (src: string | undefined) => src === "confirmed" || src === "user_entered";
  return {
    state,
    niche:
      (confirmed(personal?.resolution.sources.niche) ? personal?.resolution.profile.niche?.trim() : "") ||
      stored?.label?.trim() ||
      legacyNiche ||
      null,
    onboardingAudience: confirmed(personal?.resolution.sources.targetAudience)
      ? personal?.resolution.profile.targetAudience ?? null
      : null,
    onboardingPillars: personal?.pillars ?? [],
    /** Confirmed v2 items, edited in place by the dialog. Empty for older accounts. */
    editable: personal?.editable ?? [],
    hasActiveProfile: personal != null,
  };
}

type Db = Parameters<typeof addItem>[0];

async function requireDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
  return db as unknown as Db;
}

/**
 * Saves the audience from "How SpyReels writes". Accounts on onboarding v2
 * (rollout switch checked by the caller) with an active profile edit their confirmed audience item (the one source the coach reads);
 * older accounts update the profile's audience field. Never touches the
 * business description.
 */
export async function saveWritingAudience(
  userId: number,
  workspaceId: string | null,
  who: string,
  onboardingV2: boolean
): Promise<void> {
  const text = who.replace(/\s+/g, " ").trim();
  const src = await loadWritingProfileSources(userId, workspaceId);
  if (workspaceId && onboardingV2 && src.hasActiveProfile) {
    if (text.length > ONBOARDING_AUDIENCE_MAX_LENGTH) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Keep it under ${ONBOARDING_AUDIENCE_MAX_LENGTH} characters.` });
    }
    const db = await requireDb();
    const ctx = { userId, workspaceId };
    const current = src.editable.find(i => i.kind === "audience");
    if (current) {
      const outcome = typeof current.payload.outcome === "string" ? current.payload.outcome : "";
      const problem = typeof current.payload.problem === "string" ? current.payload.problem : undefined;
      await editItem(db, ctx, current.id, { who: text, outcome, ...(problem ? { problem } : {}) } as never);
    } else {
      await addItem(db, ctx, "audience", { who: text, outcome: "" } as never);
    }
    return;
  }
  await updateUserPersonalization(userId, { targetAudience: text });
}

/**
 * Saves pillars from "How SpyReels writes". v2 accounts: removes, keeps and
 * adds confirmed pillar items. Older accounts: stored in writing_preferences.
 */
export async function saveWritingPillars(
  userId: number,
  workspaceId: string | null,
  pillars: readonly string[],
  onboardingV2: boolean
): Promise<void> {
  const next = normalizePillars(pillars);
  const src = await loadWritingProfileSources(userId, workspaceId);
  if (workspaceId && onboardingV2 && src.hasActiveProfile) {
    const db = await requireDb();
    const ctx = { userId, workspaceId };
    const current = src.editable
      .filter(i => i.kind === "pillar")
      .map(i => ({ id: i.id, title: typeof i.payload.title === "string" ? i.payload.title : "" }));
    const plan = planPillarChanges(current, next);
    for (const id of plan.removeIds) await removeItem(db, ctx, id);
    for (const title of plan.addTitles) {
      await addItem(db, ctx, "pillar", { title, description: "", viewSharePercent: null } as never);
    }
    return;
  }
  await saveLegacyWritingPillars(userId, next);
}

/** Pillars saved in the dialog by accounts without onboarding v2 pillars. */
export async function loadLegacyWritingPillars(userId: number): Promise<string[]> {
  return (await getWritingPreferences(userId))?.pillars ?? [];
}
