import { describe, expect, it } from "vitest";
import { shouldDeferOnboarding } from "./creatorFirst";

const base = { creatorFirst: true, wouldGuide: true, pathname: "/research", pendingHandle: "chefana", deferredThisVisit: false };

describe("creator first: when setup waits", () => {
  it("lets someone with a picked creator through", () => {
    expect(shouldDeferOnboarding(base)).toBe(true);
  });
  it("keeps letting them through for the rest of this visit", () => {
    expect(shouldDeferOnboarding({ ...base, pendingHandle: null, deferredThisVisit: true })).toBe(true);
  });
  it("does nothing with the switch off", () => {
    expect(shouldDeferOnboarding({ ...base, creatorFirst: false })).toBe(false);
  });
  it("does nothing for people who came without a creator", () => {
    expect(shouldDeferOnboarding({ ...base, pendingHandle: null })).toBe(false);
  });
  it("never blocks setup itself, or people who don't need it", () => {
    expect(shouldDeferOnboarding({ ...base, pathname: "/onboarding" })).toBe(false);
    expect(shouldDeferOnboarding({ ...base, wouldGuide: false })).toBe(false);
  });
});
