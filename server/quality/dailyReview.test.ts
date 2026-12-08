import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ getDb: vi.fn(async () => null) }));
vi.mock("../_core/llm", () => ({ invokeLLM: vi.fn() }));
vi.mock("../analytics/posthogServer", () => ({ capturePostHogEvent: vi.fn(), posthogDistinctIdForUser: (id: number) => String(id) }));
vi.mock("../monitoring/alerts", () => ({ billingAlertEmail: () => null }));

import {
  buildJudgePrompt,
  isWeeklyEmailDay,
  maybeRunDailyQualityReview,
  qualityReviewOn,
  readVerdict,
  resetDailyReviewForTests,
  reviewSampleSize,
  reviewWindow,
  weeklyEmailLines,
} from "./dailyReview";

describe("daily quality review", () => {
  beforeEach(() => resetDailyReviewForTests());
  afterEach(() => {
    delete process.env.QUALITY_REVIEW;
    delete process.env.POSTHOG_API_KEY;
    delete process.env.POSTHOG_PROJECT_ID;
    vi.unstubAllGlobals();
  });

  it("is off unless QUALITY_REVIEW=on, and caps the sample", () => {
    expect(qualityReviewOn({})).toBe(false);
    expect(qualityReviewOn({ QUALITY_REVIEW: "on" })).toBe(true);
    expect(reviewSampleSize({})).toBe(8);
    expect(reviewSampleSize({ QUALITY_REVIEW_SAMPLE: "100" })).toBe(25);
    expect(reviewSampleSize({ QUALITY_REVIEW_SAMPLE: "nope" })).toBe(8);
  });

  it("reviews yesterday in UTC and emails the week after a Sunday", () => {
    expect(reviewWindow(new Date("2026-12-07T09:30:00Z"))).toEqual({
      day: "2026-12-06",
      start: "2026-12-06 00:00:00",
      end: "2026-12-07 00:00:00",
    });
    expect(isWeeklyEmailDay("2026-12-06")).toBe(true); // Sunday
    expect(isWeeklyEmailDay("2026-12-07")).toBe(false);
  });

  it("reads the judge's answer and derives the verdict from the score", () => {
    expect(readVerdict('```json\n{"score": 2, "verdict": "good", "reason": "Pillars are generic"}\n```')).toEqual({
      score: 2,
      verdict: "bad",
      reason: "Pillars are generic",
    });
    expect(readVerdict('{"score": 4}')).toEqual({ score: 4, verdict: "good", reason: "(no reason given)" });
    expect(readVerdict('{"score": 9}')).toBeNull();
    expect(readVerdict("not json")).toBeNull();
  });

  it("asks a category-specific question with the creator and the item", () => {
    const p = buildJudgePrompt("feed", "niche: Restaurants", "1. @chef 10k views: knife skills");
    expect(p.system).toMatch(/viral videos/);
    expect(p.system).toMatch(/JSON/);
    expect(p.user).toContain("niche: Restaurants");
    expect(p.user).toContain("knife skills");
  });

  it("does nothing while off, waits until 06:00 UTC, and skips without the PostHog query key", async () => {
    expect(await maybeRunDailyQualityReview(new Date("2026-12-07T09:00:00Z"))).toBe("off");
    process.env.QUALITY_REVIEW = "on";
    expect(await maybeRunDailyQualityReview(new Date("2026-12-07T05:59:00Z"))).toBe("waiting");
    expect(await maybeRunDailyQualityReview(new Date("2026-12-07T09:00:00Z"))).toBe("skipped");
    expect(await maybeRunDailyQualityReview(new Date("2026-12-07T10:00:00Z"))).toBe("done"); // once per day
  });

  it("does not review a day PostHog already has", async () => {
    process.env.QUALITY_REVIEW = "on";
    process.env.POSTHOG_API_KEY = "k";
    process.env.POSTHOG_PROJECT_ID = "1";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [[1]] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await maybeRunDailyQualityReview(new Date("2026-12-07T09:00:00Z"))).toBe("done");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("writes the weekly email in plain English", () => {
    const lines = weeklyEmailLines("2026-12-06", {
      onboarded: 45,
      activated: 17,
      categories: [
        { category: "onboarding", reviewed: 10, avg: 3.4, bad: 2, worst: [{ score: 1, reason: "Pillars ignore the bakery bio", ref: "profile:p1" }] },
        { category: "ideas", reviewed: 0, avg: null, bad: 0, worst: [] },
      ],
      counts: { research_completed: 9, research_failed: 1, research_stuck: 0, remakes_completed: 4, remakes_failed: 1, idea_scripts_completed: 0, idea_scripts_failed: 0 },
      failedCreators: ["tiktok @gone: Account doesn't exist"],
    });
    expect(lines).toContain(
      "Onboarding success: of 45 people who finished onboarding 8 to 14 days ago, 17 (38%) went on to research a creator or make a script within 7 days."
    );
    expect(lines).toContain("Onboarding (goal, audience, pillars): average 3.4 over 10 reviewed, 2 poor (20%).");
    expect(lines).toContain("  • 1/5: Pillars ignore the bakery bio [profile:p1]");
    expect(lines).toContain("Ideas for the next video: nothing reviewed this week.");
    expect(lines).toContain("Creator research: 9 of 10 finished (90%); 0 never finished.");
    expect(lines).toContain("Scripts from ideas: 0 of 0 worked (n/a).");
    expect(lines).toContain("Failed research (1):");
    expect(lines).toContain("  • tiktok @gone: Account doesn't exist");
  });
});
