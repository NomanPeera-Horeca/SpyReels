import { describe, expect, it } from "vitest";
import { coachBackgroundRewriteOn, coachRewriteIsBetter, coachStrategyOneCallOn } from "./coachSpeedFlags";
import { buildCoachStrategyOneCallPrompt } from "./coachStrategy";

const s = (overallScore: number, viewerSense: number, verdictPass = false) => ({
  overallScore,
  viewerSense,
  skipRatePrediction: 7,
  verdictPass,
});

describe("coach speed switches", () => {
  it("are off unless explicitly on", () => {
    expect(coachStrategyOneCallOn({})).toBe(false);
    expect(coachBackgroundRewriteOn({ COACH_BACKGROUND_REWRITE: "off" })).toBe(false);
    expect(coachStrategyOneCallOn({ COACH_STRATEGY_ONE_CALL: "on" })).toBe(true);
    expect(coachBackgroundRewriteOn({ COACH_BACKGROUND_REWRITE: "true" })).toBe(true);
  });
});

describe("coachRewriteIsBetter", () => {
  it("accepts a rewrite that passes where the draft failed", () => {
    expect(coachRewriteIsBetter(s(6, 6), s(7, 7, true))).toBe(true);
  });
  it("accepts a higher overall score", () => {
    expect(coachRewriteIsBetter(s(5, 4), s(6, 7))).toBe(true);
  });
  it("rejects equal scores, lower scores, and lower viewer sense", () => {
    expect(coachRewriteIsBetter(s(6, 6), s(6, 6))).toBe(false);
    expect(coachRewriteIsBetter(s(6, 7), s(5, 7))).toBe(false);
    expect(coachRewriteIsBetter(s(6, 7), s(7, 6))).toBe(false);
  });
  it("breaks an overall tie on viewer sense", () => {
    expect(coachRewriteIsBetter(s(6, 5), s(6, 6))).toBe(true);
  });
});

describe("buildCoachStrategyOneCallPrompt", () => {
  it("keeps the planner rules and asks for the pick in the same answer", () => {
    const prompt = buildCoachStrategyOneCallPrompt({
      rawIdea: "why one drink loses money",
      niche: "Cafe owners",
      targetAudience: "Small cafe owners",
    });
    expect(prompt).toContain("CREATIVE WHEN VAGUE. OBEDIENT WHEN SPECIFIC.");
    expect(prompt).toContain("Intent fidelity is the hard gate.");
    expect(prompt).toContain('"selection":{"scores"');
    expect(prompt.match(/JSON only:/g)).toHaveLength(1);
  });
});
