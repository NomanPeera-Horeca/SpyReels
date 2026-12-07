import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const capture = vi.fn();
vi.mock("../analytics/posthogServer", () => ({
  capturePostHogEvent: (...args: unknown[]) => capture(...args),
  posthogDistinctIdForUser: (id: number) => String(id),
}));

import {
  buildOnboardingSnapshot,
  firstIdeasShowToday,
  itemText,
  noteHomeIdeasShown,
  qualityTrackingOn,
  resetQualityTrackingForTests,
} from "./qualityTracking";

const profile = {
  id: "p1",
  platform: "instagram",
  normalizedHandle: "chef_amy",
  displayName: "Chef Amy",
  bio: "Restaurant owner. Kitchen tips.",
  followerCount: 1200,
  postCount: 80,
  status: "confirmed",
};

describe("quality tracking", () => {
  beforeEach(() => {
    capture.mockReset();
    resetQualityTrackingForTests();
  });
  afterEach(() => {
    delete process.env.QUALITY_TRACKING;
  });

  it("is off unless QUALITY_TRACKING=on", () => {
    expect(qualityTrackingOn({})).toBe(false);
    expect(qualityTrackingOn({ QUALITY_TRACKING: "true" })).toBe(false);
    expect(qualityTrackingOn({ QUALITY_TRACKING: " ON " })).toBe(true);
  });

  it("writes each kind as one readable line", () => {
    expect(itemText("goal", { text: "Get  more bookings" })).toBe("Get more bookings");
    expect(itemText("audience", { who: "Restaurant owners", outcome: "cut food waste", problem: "high costs" })).toBe(
      "Restaurant owners to cut food waste (problem: high costs)"
    );
    expect(itemText("pillar", { title: "Kitchen tips", description: "Fast prep" })).toBe("Kitchen tips: Fast prep");
    expect(itemText("niche", { label: "Restaurants", categoryLabel: "Food" })).toBe("Restaurants (Food)");
  });

  it("records what the AI suggested next to what the creator kept, and what changed", () => {
    const props = buildOnboardingSnapshot({
      profile,
      steps: { goal: "confirmed", audience: "confirmed", pillars: "skipped" },
      items: [
        { kind: "goal", source: "ai_suggested", status: "superseded", payload: { text: "Grow followers" } },
        { kind: "goal", source: "user_edited", status: "confirmed", payload: { text: "Get more bookings" } },
        { kind: "audience", source: "ai_suggested", status: "confirmed", payload: { who: "Owners", outcome: "save time" } },
        { kind: "pillar", source: "ai_suggested", status: "suggested", payload: { title: "Tips", description: "" } },
        { kind: "pillar", source: "ai_suggested", status: "dismissed", payload: { title: "Memes", description: "" } },
      ],
    });
    expect(props).toMatchObject({
      handle: "chef_amy",
      platform: "instagram",
      followers: 1200,
      pillars_step: "skipped",
      ai_goal: ["Grow followers"],
      final_goal: ["Get more bookings"],
      changed_goal: true,
      ai_audience: ["Owners to save time"],
      changed_audience: false,
      ai_pillar: ["Tips", "Memes"],
      final_pillar: ["Tips"],
      changed_pillar: true,
      changed_anything: true,
    });
  });

  it("sends Home ideas once per creator per day, only when switched on", () => {
    const ideas = [{ text: "Show 3 ways to cut prep time", pillar: "Tips" }];
    noteHomeIdeasShown({ userId: 7, profileId: "p1", ideas, source: "written" });
    expect(capture).not.toHaveBeenCalled();

    process.env.QUALITY_TRACKING = "on";
    noteHomeIdeasShown({ userId: 7, profileId: "p1", ideas, source: "written" });
    noteHomeIdeasShown({ userId: 7, profileId: "p1", ideas, source: "written" });
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0][0]).toMatchObject({
      distinctId: "7",
      event: "home_ideas_shown",
      properties: { profile_id: "p1", source: "written", ideas: [{ text: "Show 3 ways to cut prep time", pillar: "Tips", demand: null }] },
    });
  });

  it("counts a new day as a new show", () => {
    expect(firstIdeasShowToday(1, "p", new Date("2026-12-07T10:00:00Z"))).toBe(true);
    expect(firstIdeasShowToday(1, "p", new Date("2026-12-07T23:00:00Z"))).toBe(false);
    expect(firstIdeasShowToday(1, "p", new Date("2026-12-08T00:10:00Z"))).toBe(true);
  });
});
