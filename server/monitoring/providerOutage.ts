/**
 * When our data provider (ScrapeCreators) is down for everyone (out of
 * credits, or its servers failing), say so to the user and keep the owner
 * posted. Approved in Figma page 22 (2026-12-05).
 *
 * Switch PROVIDER_OUTAGE_MODE (off | internal | new_signups | all, default off):
 * - who sees the clear "lookups are down on our side" message in onboarding
 *   instead of "Something went wrong";
 * - when not off, the owner also gets "still down" emails (at most one per
 *   hour) and one "back to normal" email. The first "out of credit" email is
 *   the existing billing alert (server/monitoring/alerts.ts).
 *
 * Emails go to ALERT_EMAIL (else ADMIN_EMAIL). Fire-and-forget; never throws.
 */
import type { User } from "../../drizzle/schema";
import {
  isInternalUser,
  parseExperienceMode,
  readExperienceConfig,
} from "@shared/onboardingV2Access";
import { billingAlertEmail } from "./alerts";

type Env = Record<string, string | undefined>;
type OutageUser = Pick<User, "id" | "role" | "email" | "createdAt">;

export const PROVIDER_OUTAGE_MODE_ENV = "PROVIDER_OUTAGE_MODE";
export const OUTAGE_REMINDER_INTERVAL_MS = 60 * 60_000;
export const OUTAGE_RECOVERY_EMAIL_MIN_MS = 15 * 60_000;

/** Statuses that mean the provider is down for everyone, not just this account. */
export function isProviderDownStatus(status: number | null | undefined): boolean {
  return status === 402 || status === 500 || status === 502 || status === 503;
}

export function providerOutageModeOn(env: Env = process.env): boolean {
  return parseExperienceMode(env[PROVIDER_OUTAGE_MODE_ENV]) !== "off";
}

/** Whether this user sees the "lookups are down on our side" message. Pure. */
export function providerOutageMessageFor(user: OutageUser | null, env: Env = process.env): boolean {
  const mode = parseExperienceMode(env[PROVIDER_OUTAGE_MODE_ENV]);
  if (mode === "off" || !user) return false;
  if (mode === "all") return true;
  const cfg = readExperienceConfig(env);
  if (isInternalUser({ role: user.role, email: user.email, createdAt: user.createdAt }, cfg)) return true;
  return mode === "new_signups" && cfg.newSignupsFrom != null && user.createdAt >= cfg.newSignupsFrom;
}

/**
 * The lookup reason a user is shown. "provider_down" falls back to today's
 * "error" when the switch is off for them, and is counted for the owner email.
 */
export function visibleLookupReason<R extends string>(reason: R, user: OutageUser, env: Env = process.env): R | "error" {
  if (reason !== "provider_down") return reason;
  noteOutageAffectedLookup(user.id);
  return providerOutageMessageFor(user, env) ? reason : "error";
}

// ─── Owner emails ─────────────────────────────────────────────────────

export type OutageEmail = { subject: string; lines: string[] };

type OutageState = {
  downSince: number | null;
  lastStatus: number | null;
  lastEmailAt: number | null;
  lookups: number;
  people: Set<number>;
};

const state: OutageState = { downSince: null, lastStatus: null, lastEmailAt: null, lookups: 0, people: new Set() };

export function resetProviderOutageForTests(): void {
  state.downSince = null;
  state.lastStatus = null;
  state.lastEmailAt = null;
  state.lookups = 0;
  state.people = new Set();
}

export function noteOutageAffectedLookup(userId: number): void {
  if (state.downSince == null) return;
  state.lookups += 1;
  state.people.add(userId);
}

function utc(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16) + " UTC";
}

function minutes(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 120 ? `${m} min` : `${Math.round(m / 60)} hours`;
}

function causeText(status: number | null): string {
  return status === 402 ? '"402 payment required" (out of credits)' : `HTTP ${status ?? "error"} (their servers are failing)`;
}

/**
 * Remember a provider answer and decide which owner email, if any, is due.
 * Pure apart from the in-memory state; returns the email instead of sending.
 */
export function planOutageEmail(status: number, now: number): OutageEmail | null {
  if (isProviderDownStatus(status)) {
    state.lastStatus = status;
    if (state.downSince == null) {
      // The first email is the existing out-of-credit alert; start the clock.
      state.downSince = now;
      state.lastEmailAt = now;
      state.lookups = 0;
      state.people = new Set();
      return null;
    }
    if (now - (state.lastEmailAt ?? state.downSince) < OUTAGE_REMINDER_INTERVAL_MS) return null;
    state.lastEmailAt = now;
    return {
      subject: "SpyReels: Instagram lookups are still down",
      lines: [
        `Since ${utc(state.downSince)} (${minutes(now - state.downSince)}) lookups are failing with ${causeText(state.lastStatus)} from ScrapeCreators.`,
        'What users see: "Instagram lookups are down on our side for a few minutes. Try again shortly, or continue without your profile."',
        `Affected so far: ${state.lookups} lookups, ${state.people.size} ${state.people.size === 1 ? "person" : "people"} in onboarding.`,
        state.lastStatus === 402 ? "Likely fix: top up credits at https://app.scrapecreators.com" : "Likely fix: check the ScrapeCreators status page; nothing to top up.",
        'You get at most one of these per hour until it recovers, then one "back to normal" email.',
      ],
    };
  }
  if (status >= 200 && status < 300 && state.downSince != null) {
    // A blip of a few minutes is not worth a "back to normal" email.
    if (now - state.downSince < OUTAGE_RECOVERY_EMAIL_MIN_MS) {
      resetProviderOutageForTests();
      return null;
    }
    const email: OutageEmail = {
      subject: "SpyReels: Instagram lookups are back to normal",
      lines: [
        `ScrapeCreators is answering again. The outage lasted ${minutes(now - state.downSince)} (from ${utc(state.downSince)}).`,
        `Affected: ${state.lookups} lookups, ${state.people.size} ${state.people.size === 1 ? "person" : "people"} in onboarding.`,
      ],
    };
    resetProviderOutageForTests();
    return email;
  }
  return null;
}

/** Called for every provider answer. Sends the planned email when the switch is on. */
export function noteProviderOutageStatus(
  status: number,
  now = Date.now(),
  deps: { env?: Env; send?: (to: string, email: OutageEmail) => Promise<void> } = {}
): void {
  try {
    const env = deps.env ?? process.env;
    const email = planOutageEmail(status, now);
    if (!email || !providerOutageModeOn(env)) return;
    const to = billingAlertEmail(env);
    if (!to) return;
    const send =
      deps.send ??
      (async (address: string, e: OutageEmail) => {
        const { sendProviderOutageEmail } = await import("../utils/email");
        await sendProviderOutageEmail(address, e.subject, e.lines);
      });
    void Promise.resolve()
      .then(() => send(to, email))
      .catch(err => console.warn("[monitoring] outage email failed:", err instanceof Error ? err.message : err));
  } catch (err) {
    console.warn("[monitoring] outage tracking failed:", err);
  }
}
