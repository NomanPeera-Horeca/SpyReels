import { describe, expect, it } from "vitest";
import { readExperienceConfig, resolveExperienceAccess } from "./onboardingV2Access";

const cutoff = "2026-11-01T00:00:00Z";
const customer = { role: "user", email: "old@x.com", createdAt: "2025-05-01T00:00:00Z" };
const newSignup = { role: "user", email: "new@x.com", createdAt: "2026-11-02T00:00:00Z" };
const admin = { role: "admin", email: "boss@x.com", createdAt: "2024-01-01T00:00:00Z" };
const tester = { role: "user", email: "Tester@SpyReels.ai", createdAt: "2024-01-01T00:00:00Z" };

const cfg = (env: Record<string, string>) => readExperienceConfig(env);

describe("resolveExperienceAccess", () => {
  it("defaults to off for everyone, admins included", () => {
    for (const u of [customer, newSignup, admin, tester]) {
      expect(resolveExperienceAccess(u, cfg({}))).toMatchObject({
        onboarding: "legacy",
        home: "research",
      });
    }
  });

  it("unknown mode values fail closed", () => {
    expect(
      resolveExperienceAccess(admin, cfg({ ONBOARDING_V2_MODE: "on" })).onboarding
    ).toBe("legacy");
  });

  it("internal: only admins and allowlisted emails (case-insensitive)", () => {
    const c = cfg({
      ONBOARDING_V2_MODE: "internal",
      EXPERIENCE_V2_INTERNAL_EMAILS: "tester@spyreels.ai, nope",
      EXPERIENCE_V2_NEW_SIGNUPS_FROM: cutoff,
    });
    expect(resolveExperienceAccess(admin, c).onboarding).toBe("v2");
    expect(resolveExperienceAccess(tester, c)).toMatchObject({ onboarding: "v2", internal: true });
    expect(resolveExperienceAccess(newSignup, c).onboarding).toBe("legacy");
    expect(resolveExperienceAccess(customer, c).onboarding).toBe("legacy");
  });

  it("new_signups: 100% of accounts created at/after the cutoff; existing customers never", () => {
    const c = cfg({ ONBOARDING_V2_MODE: "new_signups", EXPERIENCE_V2_NEW_SIGNUPS_FROM: cutoff });
    expect(resolveExperienceAccess(newSignup, c).onboarding).toBe("v2");
    expect(
      resolveExperienceAccess({ ...newSignup, createdAt: cutoff }, c).onboarding
    ).toBe("v2");
    expect(resolveExperienceAccess(customer, c).onboarding).toBe("legacy");
    expect(resolveExperienceAccess(admin, c).onboarding).toBe("v2");
  });

  it("all: every signed-in user, new and returning, gets v2 (Home v2 too when its switch is all)", () => {
    const c = cfg({ ONBOARDING_V2_MODE: "all", HOME_V2_MODE: "all" });
    for (const u of [customer, newSignup, admin, tester]) {
      expect(resolveExperienceAccess(u, c)).toMatchObject({ onboarding: "v2", home: "v2" });
    }
    // Signed-out visitors still get the legacy experience.
    expect(resolveExperienceAccess(null, c)).toMatchObject({ onboarding: "legacy", home: "research" });
  });

  it("all: Home stays on research while only the onboarding switch is all", () => {
    const c = cfg({ ONBOARDING_V2_MODE: "all", HOME_V2_MODE: "off" });
    expect(resolveExperienceAccess(customer, c)).toMatchObject({ onboarding: "v2", home: "research" });
  });

  it("all: switching back to off is the immediate rollback for every user", () => {
    const on = cfg({ ONBOARDING_V2_MODE: "all", HOME_V2_MODE: "all" });
    const off = cfg({ ONBOARDING_V2_MODE: "off", HOME_V2_MODE: "off" });
    expect(resolveExperienceAccess(customer, on)).toMatchObject({ onboarding: "v2", home: "v2" });
    expect(resolveExperienceAccess(customer, off)).toMatchObject({ onboarding: "legacy", home: "research" });
  });

  it("new_signups without a valid cutoff only lets internal users in", () => {
    for (const from of [undefined, "", "not-a-date"]) {
      const env: Record<string, string> = { ONBOARDING_V2_MODE: "new_signups" };
      if (from !== undefined) env.EXPERIENCE_V2_NEW_SIGNUPS_FROM = from;
      expect(resolveExperienceAccess(newSignup, cfg(env)).onboarding).toBe("legacy");
      expect(resolveExperienceAccess(admin, cfg(env)).onboarding).toBe("v2");
    }
  });

  it("Home v2 never turns on without onboarding v2 for the same user", () => {
    const c = cfg({ HOME_V2_MODE: "internal", ONBOARDING_V2_MODE: "off" });
    expect(resolveExperienceAccess(admin, c).home).toBe("research");
    const both = cfg({ HOME_V2_MODE: "internal", ONBOARDING_V2_MODE: "new_signups", EXPERIENCE_V2_NEW_SIGNUPS_FROM: cutoff });
    expect(resolveExperienceAccess(admin, both).home).toBe("v2");
    expect(resolveExperienceAccess(newSignup, both)).toMatchObject({ onboarding: "v2", home: "research" });
  });

  it("rollback: switching the mode to off removes access immediately", () => {
    const on = cfg({ ONBOARDING_V2_MODE: "new_signups", HOME_V2_MODE: "new_signups", EXPERIENCE_V2_NEW_SIGNUPS_FROM: cutoff });
    expect(resolveExperienceAccess(newSignup, on)).toMatchObject({ onboarding: "v2", home: "v2" });
    const off = cfg({ ONBOARDING_V2_MODE: "off", HOME_V2_MODE: "new_signups", EXPERIENCE_V2_NEW_SIGNUPS_FROM: cutoff });
    expect(resolveExperienceAccess(newSignup, off)).toMatchObject({ onboarding: "legacy", home: "research" });
  });

  it("signed-out visitors get the legacy experience", () => {
    expect(resolveExperienceAccess(null, cfg({ ONBOARDING_V2_MODE: "internal" }))).toEqual({
      onboarding: "legacy",
      home: "research",
      sidebar: "legacy",
      research: "legacy",
      saved: "legacy",
      exploreLibrary: false,
      creatorFirst: false,
      internal: false,
    });
  });
});

describe("sidebar v2 (SIDEBAR_V2_MODE)", () => {
  it("is off by default for everyone, admins included", () => {
    for (const u of [customer, newSignup, admin, tester]) {
      expect(resolveExperienceAccess(u, cfg({})).sidebar).toBe("legacy");
    }
  });

  it("internal: admins and allowlisted testers only", () => {
    const c = cfg({ SIDEBAR_V2_MODE: "internal", EXPERIENCE_V2_INTERNAL_EMAILS: "tester@spyreels.ai" });
    expect(resolveExperienceAccess(admin, c).sidebar).toBe("v2");
    expect(resolveExperienceAccess(tester, c).sidebar).toBe("v2");
    expect(resolveExperienceAccess(customer, c).sidebar).toBe("legacy");
  });

  it("does not depend on onboarding or Home v2", () => {
    const c = cfg({ SIDEBAR_V2_MODE: "all", ONBOARDING_V2_MODE: "off", HOME_V2_MODE: "off" });
    expect(resolveExperienceAccess(customer, c)).toMatchObject({ onboarding: "legacy", home: "research", sidebar: "v2" });
  });

  it("unknown values fail closed", () => {
    expect(resolveExperienceAccess(admin, cfg({ SIDEBAR_V2_MODE: "yes" })).sidebar).toBe("legacy");
  });
});

describe("combined Creator Research (RESEARCH_V2_MODE)", () => {
  it("is off by default", () => {
    expect(resolveExperienceAccess(admin, cfg({ SIDEBAR_V2_MODE: "all" })).research).toBe("legacy");
  });

  it("needs the new sidebar too (its links assume it)", () => {
    expect(resolveExperienceAccess(customer, cfg({ RESEARCH_V2_MODE: "all" })).research).toBe("legacy");
    expect(resolveExperienceAccess(customer, cfg({ RESEARCH_V2_MODE: "all", SIDEBAR_V2_MODE: "all" })).research).toBe("v2");
  });

  it("internal: admins only while customers keep today's pages", () => {
    const c = cfg({ RESEARCH_V2_MODE: "internal", SIDEBAR_V2_MODE: "all" });
    expect(resolveExperienceAccess(admin, c).research).toBe("v2");
    expect(resolveExperienceAccess(customer, c).research).toBe("legacy");
  });
});

describe("combined Saved page (SAVED_V2_MODE)", () => {
  it("is off by default", () => {
    expect(resolveExperienceAccess(admin, cfg({ SIDEBAR_V2_MODE: "all" })).saved).toBe("legacy");
  });

  it("needs the new sidebar too", () => {
    expect(resolveExperienceAccess(customer, cfg({ SAVED_V2_MODE: "all" })).saved).toBe("legacy");
    expect(resolveExperienceAccess(customer, cfg({ SAVED_V2_MODE: "all", SIDEBAR_V2_MODE: "all" })).saved).toBe("v2");
  });

  it("internal: admins only while customers keep today's pages", () => {
    const c = cfg({ SAVED_V2_MODE: "internal", SIDEBAR_V2_MODE: "all" });
    expect(resolveExperienceAccess(admin, c).saved).toBe("v2");
    expect(resolveExperienceAccess(customer, c).saved).toBe("legacy");
  });
});

describe("TikTok + YouTube on Explore creators (EXPLORE_LIBRARY_MODE)", () => {
  const on = { SIDEBAR_V2_MODE: "all", RESEARCH_V2_MODE: "all" };
  it("is off by default", () => {
    expect(resolveExperienceAccess(customer, cfg(on)).exploreLibrary).toBe(false);
  });
  it("needs the combined Creator Research page", () => {
    expect(resolveExperienceAccess(customer, cfg({ EXPLORE_LIBRARY_MODE: "all", SIDEBAR_V2_MODE: "all" })).exploreLibrary).toBe(false);
    expect(resolveExperienceAccess(customer, cfg({ ...on, EXPLORE_LIBRARY_MODE: "all" })).exploreLibrary).toBe(true);
    // Creator first needs onboarding v2 (setup happens after) and is off by default.
    expect(resolveExperienceAccess(customer, cfg(on)).creatorFirst).toBe(false);
    expect(resolveExperienceAccess(customer, cfg({ CREATOR_FIRST_MODE: "all" })).creatorFirst).toBe(false);
    expect(resolveExperienceAccess(customer, cfg({ ...on, ONBOARDING_V2_MODE: "all", CREATOR_FIRST_MODE: "all" })).creatorFirst).toBe(true);
  });
});
