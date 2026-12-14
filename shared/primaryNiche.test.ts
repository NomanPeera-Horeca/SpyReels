import { describe, expect, it } from "vitest";
import { resolvePrimaryNicheLabel } from "./primaryNiche";

describe("resolvePrimaryNicheLabel", () => {
  it("uses the onboarding niche when there is no business description", () => {
    expect(
      resolvePrimaryNicheLabel({
        businessDescription: null,
        selectedNicheSlugs: [],
        activeNicheLabel: "restaurant dining and recipes",
      })
    ).toBe("restaurant dining and recipes");
  });

  it("falls back to the old rules when no onboarding niche is saved", () => {
    const label = resolvePrimaryNicheLabel({ selectedNicheSlugs: [], activeNicheLabel: "  " });
    expect(label.toLowerCase()).toContain("business");
  });
});
