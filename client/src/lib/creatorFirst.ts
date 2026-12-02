/**
 * "Creator first" (Figma page 18, section D, approved 2026-12-02): someone who
 * signs up with a creator already picked sees that creator's research before
 * setup. Setup is only put off for this visit (this tab); the "Finish setup"
 * banner stays until setup is done, and the next visit opens setup as usual.
 */
import { peekResearchPendingHandle } from "@/lib/researchPendingHandle";

const DEFERRED_KEY = "spyreels:onboarding_deferred";
const BANNER_HIDDEN_KEY = "spyreels:finish_setup_hidden";

export type DeferredSetup = { handle: string };

function session(): Storage | null {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** Setup was put off this visit (and for which creator), else null. */
export function readOnboardingDeferred(): DeferredSetup | null {
  try {
    const raw = session()?.getItem(DEFERRED_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<DeferredSetup>;
    return typeof v.handle === "string" && v.handle ? { handle: v.handle } : null;
  } catch {
    return null;
  }
}

export function markOnboardingDeferred(handle: string): void {
  try {
    session()?.setItem(DEFERRED_KEY, JSON.stringify({ handle }));
  } catch {
    /* ignore */
  }
}

/** Setup finished (or the visit ends): stop putting it off. */
export function clearOnboardingDeferred(): void {
  try {
    session()?.removeItem(DEFERRED_KEY);
    session()?.removeItem(BANNER_HIDDEN_KEY);
  } catch {
    /* ignore */
  }
}

export function hideFinishSetupBanner(): void {
  try {
    session()?.setItem(BANNER_HIDDEN_KEY, "1");
  } catch {
    /* ignore */
  }
}

export function isFinishSetupBannerHidden(): boolean {
  try {
    return session()?.getItem(BANNER_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Should the onboarding gate let this person through to their creator?
 * Only with the switch on, only when setup would otherwise be shown, never on
 * /onboarding itself, and only if they arrived with a creator (or already got
 * through earlier in this visit). Pure apart from the inputs.
 */
export function shouldDeferOnboarding(args: {
  creatorFirst: boolean;
  wouldGuide: boolean;
  pathname: string;
  pendingHandle: string | null;
  deferredThisVisit: boolean;
}): boolean {
  if (!args.creatorFirst || !args.wouldGuide) return false;
  if (args.pathname === "/onboarding") return false;
  return Boolean(args.pendingHandle) || args.deferredThisVisit;
}

/** Reads storage and applies shouldDeferOnboarding; remembers the deferral for this visit. */
export function deferOnboardingNow(args: { creatorFirst: boolean; wouldGuide: boolean; pathname: string }): boolean {
  const pending = peekResearchPendingHandle().handle;
  const deferred = readOnboardingDeferred();
  const defer = shouldDeferOnboarding({
    ...args,
    pendingHandle: pending,
    deferredThisVisit: deferred !== null,
  });
  if (defer && !deferred && pending) markOnboardingDeferred(pending);
  return defer;
}
