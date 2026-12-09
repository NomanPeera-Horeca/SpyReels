/**
 * First visit without "Restoring your progress" (Figma page 26, approved
 * 2026-12-09). Behind FIRST_VISIT_FAST_ENTRY, off by default.
 *
 * "Restoring your progress" is only true for someone who already saved
 * onboarding answers and left. A brand-new customer gets a quiet outline of
 * the page instead (after a short delay, so a fast load shows nothing).
 */

/** Server env value -> on/off. Anything but an explicit yes stays off. */
export function parseFirstVisitFlag(value: string | undefined | null): boolean {
  return /^(1|true|on|yes)$/i.test((value ?? "").trim());
}

/** Wait before the outline appears: a fast load shows nothing at all. */
export const FIRST_VISIT_OUTLINE_DELAY_MS = 300;

/**
 * `onboardingEnteredAt` counts as "left something" only when it was stamped
 * before this page load. Opening onboarding stamps it right away, so a
 * stamp from this visit means a brand-new customer, not a returning one.
 */
export const ENTERED_GRACE_MS = 5000;

export function enteredBeforeThisVisit(enteredAt: unknown, pageLoadedAt: number): boolean {
  if (!enteredAt) return false;
  const date = enteredAt instanceof Date ? enteredAt : new Date(String(enteredAt));
  const time = date.getTime();
  if (Number.isNaN(time)) return false;
  return time < pageLoadedAt - ENTERED_GRACE_MS;
}

export type EntryWaitView =
  /** Switch off: today's "Restoring your progress" screen, unchanged. */
  | "today"
  /** Saved answers are known to exist: "Restoring your progress" is true. */
  | "restoring"
  /** Nothing saved is known: quiet outline, no words. */
  | "outline";

/**
 * What a loading wait shows. `flag` is null while the switch is still being
 * read (same request batch as sign-in): the quiet outline, which is delayed,
 * so no "Restoring" text flashes for a new customer.
 */
export function entryWaitView(input: { flag: boolean | null; savedProgressSeen: boolean }): EntryWaitView {
  if (input.flag === false) return "today";
  return input.savedProgressSeen ? "restoring" : "outline";
}
