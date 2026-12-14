import { describe, expect, it } from "vitest";
import { inferNicheFromText } from "./creatorContextInference";
import { defaultExploreNicheSlug } from "./exploreNicheDefault";

describe("defaultExploreNicheSlug", () => {
  it("starts on the onboarding niche when the list has it", () => {
    const slug = inferNicheFromText("restaurant dining and recipes")?.slug;
    expect(slug).toBeTruthy();
    expect(
      defaultExploreNicheSlug({ activeNicheLabel: "restaurant dining and recipes", selectedNicheSlugs: [], availableSlugs: [slug!, "fitness"] })
    ).toBe(slug);
  });

  it("falls back to old onboarding picks, then all", () => {
    expect(defaultExploreNicheSlug({ selectedNicheSlugs: ["x", "fitness"], availableSlugs: ["fitness"] })).toBe("fitness");
    expect(defaultExploreNicheSlug({ activeNicheLabel: "zzqq", selectedNicheSlugs: [], availableSlugs: ["fitness"] })).toBe("all");
  });
});
