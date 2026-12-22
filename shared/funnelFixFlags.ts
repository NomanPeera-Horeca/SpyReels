/**
 * New-user funnel fixes (replay review, 2026-12-22). Each one is behind its
 * own server switch, off by default, read at runtime (no redeploy needed):
 *
 * - QUIET_ACCOUNT_EARLY_STOP: a TikTok or Instagram account with no posts in
 *   the research window stops paging once it has enough older posts to show,
 *   instead of paging until the 5-minute cutoff.
 * - PREVIEW_PLAY_IOS_FIX: inline and enlarged previews start on iPhone/Safari
 *   (play is started as soon as the video element mounts, retried muted if
 *   the browser refuses sound, and reported if it never starts).
 * - SCRIPT_WITHOUT_PROFILE: scripts and the coach use sensible defaults
 *   instead of "Complete your profile in Settings" for someone who skipped
 *   onboarding (free tool -> sign-up -> research).
 * - RESEARCH_PLATFORM_CARRY: the research page opens on the platform the
 *   person came in on (free tool or onboarding), not always Instagram.
 */

/** Env value -> on/off. Anything but an explicit yes stays off. */
export function parseOnFlag(value: string | undefined | null): boolean {
  return /^(1|true|on|yes)$/i.test((value ?? "").trim());
}

export function quietAccountEarlyStopOn(env: Record<string, string | undefined> = process.env): boolean {
  return parseOnFlag(env.QUIET_ACCOUNT_EARLY_STOP);
}

export function scriptWithoutProfileOn(env: Record<string, string | undefined> = process.env): boolean {
  return parseOnFlag(env.SCRIPT_WITHOUT_PROFILE);
}

/** The client-facing switches, sent by auth.clientFlags. */
export function funnelClientFlags(env: Record<string, string | undefined> = process.env) {
  return {
    previewPlayIosFix: parseOnFlag(env.PREVIEW_PLAY_IOS_FIX),
    researchPlatformCarry: parseOnFlag(env.RESEARCH_PLATFORM_CARRY),
  };
}

/** Empty pages in a row before a quiet account stops paging. */
export const QUIET_ACCOUNT_EMPTY_PAGES = 2;

/**
 * Stop paging an account that has posted nothing inside the research window,
 * once we already hold enough older posts to show. Posts arrive newest first,
 * so after a couple of pages with nothing recent, later pages are only older.
 */
export function shouldStopQuietAccount(args: {
  enabled: boolean;
  inWindowCount: number;
  consecutiveInWindowEmptyPages: number;
  collectedCount: number;
  minDisplay: number;
}): boolean {
  return (
    args.enabled &&
    args.inWindowCount === 0 &&
    args.consecutiveInWindowEmptyPages >= QUIET_ACCOUNT_EMPTY_PAGES &&
    args.collectedCount >= args.minDisplay
  );
}
