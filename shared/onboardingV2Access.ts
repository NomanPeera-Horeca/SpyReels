/**
 * Who sees the new onboarding and Home v2 (Phase 5, CEO approved 2026-10-16).
 *
 * The decision is made on the SERVER per signed-in user, from environment
 * settings, so it can change without a rebuild:
 *
 *   ONBOARDING_V2_MODE   off | internal | new_signups | all   (default off)
 *   HOME_V2_MODE         off | internal | new_signups | all   (default off)
 *   EXPERIENCE_V2_INTERNAL_EMAILS   comma separated allowlist
 *   EXPERIENCE_V2_NEW_SIGNUPS_FROM  ISO time; accounts created at or after it
 *
 * - off: nobody. This is the rollback: set it and restart.
 * - internal: admins (role = admin) and allowlisted emails only.
 * - new_signups: internal users, plus accounts created at or after the
 *   cutoff. Existing customers never qualify. If the cutoff is missing or
 *   invalid, only internal users qualify (fails closed).
 * - all: every signed-in user, new and returning. Returning customers keep
 *   their saved data and preferences; completed onboarding is not repeated.
 *   Still subject to the server's personalization-table readiness check.
 *
 * Home v2 is only ever on for a user who also gets onboarding v2, so Home
 * can never ship ahead of onboarding.
 *
 *   SIDEBAR_V2_MODE      off | internal | new_signups | all   (default off)
 *   RESEARCH_V2_MODE     off | internal | new_signups | all   (default off)
 *   SAVED_V2_MODE        off | internal | new_signups | all   (default off)
 *   EXPLORE_LIBRARY_MODE off | internal | new_signups | all   (default off)
 *   CREATOR_FIRST_MODE   off | internal | new_signups | all   (default off)
 *
 * The simplified sidebar (Figma page 18, approved 2026-11-23) is independent
 * of onboarding: it only changes navigation, never data. The combined Creator
 * Research page (same Figma page) has its own switch and is only ever on for a
 * user who also has the new sidebar (its links assume it). The combined Saved
 * page (Saved + Collected, Figma page 19) follows the same rule. TikTok and
 * YouTube creators on Creator Research → Explore (from the library) need the
 * combined Creator Research page. "Creator first" (Figma page 18, section D,
 * approved 2026-12-02): someone who signs up with a creator already picked sees
 * that creator's research before setup; it needs onboarding v2 (setup after).
 *
 * Unknown values fail closed to off.
 */
export const EXPERIENCE_MODES = ["off", "internal", "new_signups", "all"] as const;
export type ExperienceMode = (typeof EXPERIENCE_MODES)[number];

export const ONBOARDING_V2_MODE_ENV = "ONBOARDING_V2_MODE";
export const HOME_V2_MODE_ENV = "HOME_V2_MODE";
export const SIDEBAR_V2_MODE_ENV = "SIDEBAR_V2_MODE";
export const RESEARCH_V2_MODE_ENV = "RESEARCH_V2_MODE";
export const SAVED_V2_MODE_ENV = "SAVED_V2_MODE";
export const EXPLORE_LIBRARY_MODE_ENV = "EXPLORE_LIBRARY_MODE";
export const CREATOR_FIRST_MODE_ENV = "CREATOR_FIRST_MODE";
export const EXPERIENCE_V2_INTERNAL_EMAILS_ENV = "EXPERIENCE_V2_INTERNAL_EMAILS";
export const EXPERIENCE_V2_NEW_SIGNUPS_FROM_ENV = "EXPERIENCE_V2_NEW_SIGNUPS_FROM";

export function parseExperienceMode(raw: string | undefined | null): ExperienceMode {
  const v = (raw ?? "").trim().toLowerCase();
  return (EXPERIENCE_MODES as readonly string[]).includes(v)
    ? (v as ExperienceMode)
    : "off";
}

export function parseEmailAllowlist(raw: string | undefined | null): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map(e => e.trim().toLowerCase())
      .filter(e => e.includes("@"))
  );
}

export function parseCutoff(raw: string | undefined | null): Date | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type ExperienceConfig = {
  onboardingMode: ExperienceMode;
  homeMode: ExperienceMode;
  sidebarMode: ExperienceMode;
  researchMode: ExperienceMode;
  savedMode: ExperienceMode;
  exploreLibraryMode: ExperienceMode;
  creatorFirstMode: ExperienceMode;
  internalEmails: Set<string>;
  newSignupsFrom: Date | null;
};

export function readExperienceConfig(
  env: Record<string, string | undefined>
): ExperienceConfig {
  return {
    onboardingMode: parseExperienceMode(env[ONBOARDING_V2_MODE_ENV]),
    homeMode: parseExperienceMode(env[HOME_V2_MODE_ENV]),
    sidebarMode: parseExperienceMode(env[SIDEBAR_V2_MODE_ENV]),
    researchMode: parseExperienceMode(env[RESEARCH_V2_MODE_ENV]),
    savedMode: parseExperienceMode(env[SAVED_V2_MODE_ENV]),
    exploreLibraryMode: parseExperienceMode(env[EXPLORE_LIBRARY_MODE_ENV]),
    creatorFirstMode: parseExperienceMode(env[CREATOR_FIRST_MODE_ENV]),
    internalEmails: parseEmailAllowlist(env[EXPERIENCE_V2_INTERNAL_EMAILS_ENV]),
    newSignupsFrom: parseCutoff(env[EXPERIENCE_V2_NEW_SIGNUPS_FROM_ENV]),
  };
}

export type ExperienceUser = {
  role: string | null | undefined;
  email: string | null | undefined;
  createdAt: Date | string | null | undefined;
};

export type ExperienceAccess = {
  onboarding: "legacy" | "v2";
  home: "research" | "v2";
  /** Navigation: today's sidebar, or the simplified one (SIDEBAR_V2_MODE). */
  sidebar: "legacy" | "v2";
  /** Creator Research: today's two pages, or the combined page (RESEARCH_V2_MODE). */
  research: "legacy" | "v2";
  /** Saved: today's Saved + Collected pages, or one combined page (SAVED_V2_MODE). */
  saved: "legacy" | "v2";
  /** Explore creators: Instagram only, or TikTok + YouTube from the library too (EXPLORE_LIBRARY_MODE). */
  exploreLibrary: boolean;
  /** Signed up with a creator picked: show that creator before setup (CREATOR_FIRST_MODE). */
  creatorFirst: boolean;
  /** True for admins and allowlisted testers (used to exclude from analytics). */
  internal: boolean;
};

export function isInternalUser(user: ExperienceUser, cfg: ExperienceConfig): boolean {
  if (user.role === "admin") return true;
  const email = (user.email ?? "").trim().toLowerCase();
  return email !== "" && cfg.internalEmails.has(email);
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function qualifies(
  mode: ExperienceMode,
  user: ExperienceUser,
  cfg: ExperienceConfig,
  internal: boolean
): boolean {
  if (mode === "off") return false;
  if (mode === "all") return true;
  if (internal) return true;
  if (mode !== "new_signups" || !cfg.newSignupsFrom) return false;
  const created = toDate(user.createdAt);
  return created !== null && created.getTime() >= cfg.newSignupsFrom.getTime();
}

export function resolveExperienceAccess(
  user: ExperienceUser | null,
  cfg: ExperienceConfig
): ExperienceAccess {
  if (!user) return { onboarding: "legacy", home: "research", sidebar: "legacy", research: "legacy", saved: "legacy", exploreLibrary: false, creatorFirst: false, internal: false };
  const internal = isInternalUser(user, cfg);
  const onboardingV2 = qualifies(cfg.onboardingMode, user, cfg, internal);
  const homeV2 = onboardingV2 && qualifies(cfg.homeMode, user, cfg, internal);
  const sidebarV2 = qualifies(cfg.sidebarMode, user, cfg, internal);
  const researchV2 = sidebarV2 && qualifies(cfg.researchMode, user, cfg, internal);
  const savedV2 = sidebarV2 && qualifies(cfg.savedMode, user, cfg, internal);
  const exploreLibrary = researchV2 && qualifies(cfg.exploreLibraryMode, user, cfg, internal);
  const creatorFirst = onboardingV2 && qualifies(cfg.creatorFirstMode, user, cfg, internal);
  return {
    onboarding: onboardingV2 ? "v2" : "legacy",
    home: homeV2 ? "v2" : "research",
    sidebar: sidebarV2 ? "v2" : "legacy",
    research: researchV2 ? "v2" : "legacy",
    saved: savedV2 ? "v2" : "legacy",
    exploreLibrary,
    creatorFirst,
    internal,
  };
}
