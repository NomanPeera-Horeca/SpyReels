import { parseOnFlag } from "./funnelFixFlags";

/**
 * Script-writing speed-ups (latency review, 2026-12-22). A script took about
 * 2 minutes: two strategy calls (~25s), the writer (~23s), then the judge plus
 * one rewrite (~54s) that rarely lifted the script past the bar. Each fix is
 * behind its own server switch, off by default, read at runtime:
 *
 * - COACH_STRATEGY_ONE_CALL: plan the three angles and pick the winner in one
 *   AI call instead of two. Falls back to the two-call path if the combined
 *   answer is incomplete.
 * - COACH_BACKGROUND_REWRITE: the script is shown after the first draft and one
 *   quality check. If the check fails, the rewrite runs after the person has
 *   the script, and the saved copy is replaced only when the rewrite scores
 *   higher and the person has not edited the script.
 */
export function coachStrategyOneCallOn(env: Record<string, string | undefined> = process.env): boolean {
  return parseOnFlag(env.COACH_STRATEGY_ONE_CALL);
}

export function coachBackgroundRewriteOn(env: Record<string, string | undefined> = process.env): boolean {
  return parseOnFlag(env.COACH_BACKGROUND_REWRITE);
}

type JudgeScoreLike = {
  overallScore: number;
  viewerSense: number;
  skipRatePrediction: number;
  verdictPass: boolean;
};

/**
 * True when the rewrite is clearly better than the draft the person already
 * has: it passes where the draft failed, or it scores higher overall (ties
 * broken by viewer sense), without dropping below the draft on viewer sense.
 */
export function coachRewriteIsBetter(before: JudgeScoreLike, after: JudgeScoreLike): boolean {
  if (after.verdictPass && !before.verdictPass) return true;
  if (after.viewerSense < before.viewerSense) return false;
  if (after.overallScore > before.overallScore) return true;
  return after.overallScore === before.overallScore && after.viewerSense > before.viewerSense;
}
