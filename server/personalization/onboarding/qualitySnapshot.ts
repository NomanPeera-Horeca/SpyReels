/**
 * Sends onboarding_profile_snapshot to PostHog when a creator finishes
 * onboarding (QUALITY_TRACKING=on). Read-only: loads the creator's own
 * profile, progress and items by the profile id completeOnboarding returned,
 * scoped to the signed-in member's workspace. See server/quality/qualityTracking.ts.
 */
import { and, eq } from "drizzle-orm";
import { personalizationItems, personalizationProgress, socialProfiles } from "../../../drizzle/personalizationSchema";
import type { Db } from "../db/analysisStore";
import { capturePostHogEvent, posthogDistinctIdForUser } from "../../analytics/posthogServer";
import { buildOnboardingSnapshot, qualityTrackingOn } from "../../quality/qualityTracking";

/** Load the profile and send onboarding_profile_snapshot. Never throws. */
export async function captureOnboardingSnapshot(
  db: Db,
  args: { userId: number; workspaceId: string; profileId: string }
): Promise<void> {
  if (!qualityTrackingOn()) return;
  try {
    const [profile] = await db
      .select()
      .from(socialProfiles)
      .where(and(eq(socialProfiles.id, args.profileId), eq(socialProfiles.workspaceId, args.workspaceId)))
      .limit(1);
    if (!profile) return;
    const [progress] = await db
      .select()
      .from(personalizationProgress)
      .where(eq(personalizationProgress.socialProfileId, profile.id))
      .limit(1);
    const items = await db
      .select({
        kind: personalizationItems.kind,
        source: personalizationItems.source,
        status: personalizationItems.status,
        payload: personalizationItems.payload,
      })
      .from(personalizationItems)
      .where(and(eq(personalizationItems.socialProfileId, profile.id), eq(personalizationItems.workspaceId, args.workspaceId)));
    await capturePostHogEvent({
      distinctId: posthogDistinctIdForUser(args.userId),
      event: "onboarding_profile_snapshot",
      properties: buildOnboardingSnapshot({
        profile,
        steps: progress
          ? { goal: progress.goalStatus, audience: progress.audienceStatus, pillars: progress.pillarsStatus }
          : null,
        items,
      }),
    });
  } catch (err) {
    console.warn("[quality] onboarding_snapshot_failed", { error: err instanceof Error ? err.message : String(err) });
  }
}
