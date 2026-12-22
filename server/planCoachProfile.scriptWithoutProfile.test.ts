import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SCRIPT_WITHOUT_PROFILE: people who sign up from a free tool and go straight
 * to research never see onboarding. Today their first script fails with
 * "Complete your profile in Settings" (412s on Dec 13, 15 and 22). With the
 * switch on they get a script from the defaults instead.
 */
const state = {
  selectedNicheSlugs: [] as string[],
  businessDescription: null as string | null,
  targetAudience: null as string | null,
  onboardingCompletedAt: null as Date | null,
  onboardingSkippedAt: null as Date | null,
};

vi.mock("./db", () => ({
  getDb: vi.fn(),
  getOnboardingState: vi.fn(async () => state),
  updateUserPersonalization: vi.fn(),
}));
vi.mock("./personalization/activeNiche", () => ({ loadActiveNichePayload: vi.fn(async () => null) }));
vi.mock("./personalization/coachProfileLoader", () => ({
  coachBrandDescription: vi.fn((d: string | null) => d),
  loadCoachPersonalization: vi.fn(async () => ({
    resolution: { hasEnoughToPlan: false, profile: { niche: "x", targetAudience: "y", brandDescription: null } },
    goals: [],
    pillars: [],
  })),
}));
vi.mock("./personalization/onboarding/onboardingService", () => ({
  addItem: vi.fn(),
  editItem: vi.fn(),
  removeItem: vi.fn(),
}));
vi.mock("./writingPreferences", () => ({
  getWritingPreferences: vi.fn(),
  loadWritingVoiceLine: vi.fn(),
  saveLegacyWritingPillars: vi.fn(),
  writesDialogV2On: () => false,
}));

import { getCreatorCoachProfile } from "./planCoachProfile";

describe("getCreatorCoachProfile for someone who skipped onboarding", () => {
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => vi.unstubAllEnvs());

  it("switch off: still asks them to complete their profile (today's behaviour)", async () => {
    await expect(getCreatorCoachProfile(1)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(
      getCreatorCoachProfile(1, { confirmedProfile: true, workspaceId: "w" })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("switch on: returns a usable default profile instead of blocking", async () => {
    vi.stubEnv("SCRIPT_WITHOUT_PROFILE", "on");
    const p = await getCreatorCoachProfile(1);
    expect(p.targetAudience).toBe("General audience");
    expect(p.brandDescription).toBeNull();
    expect(p.niche.length).toBeGreaterThan(0);
    const agent = await getCreatorCoachProfile(1, { confirmedProfile: true, workspaceId: "w" });
    expect(agent.targetAudience).toBe("General audience");
  });
});
