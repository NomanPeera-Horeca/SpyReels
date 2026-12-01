import { isValidInstagramHandleNormalized } from "@shared/instagramHandle";

/** Session keys for landing → Research handle handoff after sign-in. */
export const RESEARCH_PENDING_HANDLE_KEY = "spyreels:research_pending_handle";
export const RESEARCH_AUTOSTART_KEY = "spyreels:research_autostart";
export const RESEARCH_PENDING_PLATFORM_KEY = "spyreels:research_pending_platform";

export type ResearchPendingPlatform = "instagram" | "tiktok" | "youtube";

export function safeAuthReturnTo(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  return trimmed;
}

export function parseLandingAuthQuery(search: string): {
  auth: "login" | "signup" | null;
  returnTo?: string;
  researchHandle?: string;
} {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const authRaw = params.get("auth");
  const auth = authRaw === "login" || authRaw === "signup" ? authRaw : null;
  const handle = params.get("researchHandle")?.trim().replace(/^@+/, "").toLowerCase() ?? "";
  return {
    auth,
    returnTo: safeAuthReturnTo(params.get("returnTo")),
    researchHandle: handle && isValidInstagramHandleNormalized(handle) ? handle : undefined,
  };
}

export function applyLandingAuthHandoff(search: string): ReturnType<typeof parseLandingAuthQuery> {
  const parsed = parseLandingAuthQuery(search);
  if (parsed.researchHandle) {
    stashResearchHandleForAfterAuth(parsed.researchHandle, true, "instagram");
  }
  return parsed;
}

/**
 * How long a creator picked before sign-up stays remembered. Kept in
 * localStorage (not only this tab) so it survives sign-up in another tab,
 * a reload, or onboarding, and is cleared once that research starts
 * (PostHog Nov 24 - Dec 1: about 1 in 3 free-tool sign-ups lost it).
 */
export const RESEARCH_PENDING_TTL_MS = 60 * 60_000;
const RESEARCH_PENDING_AT_KEY = "spyreels:research_pending_at";
const KEYS = [
  RESEARCH_PENDING_HANDLE_KEY,
  RESEARCH_AUTOSTART_KEY,
  RESEARCH_PENDING_PLATFORM_KEY,
  RESEARCH_PENDING_AT_KEY,
] as const;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function stores(): Store[] {
  const out: Store[] = [];
  try {
    if (typeof localStorage !== "undefined") out.push(localStorage);
  } catch {
    /* blocked */
  }
  try {
    if (typeof sessionStorage !== "undefined") out.push(sessionStorage);
  } catch {
    /* blocked */
  }
  return out;
}

export function stashResearchHandleForAfterAuth(
  handle: string,
  autostart = true,
  platform: ResearchPendingPlatform = "instagram",
  now = Date.now()
): void {
  const cleaned = handle.replace(/^@/, "").trim().toLowerCase();
  if (!cleaned) return;
  for (const store of stores()) {
    try {
      store.setItem(RESEARCH_PENDING_HANDLE_KEY, cleaned);
      store.setItem(RESEARCH_AUTOSTART_KEY, autostart ? "1" : "0");
      store.setItem(RESEARCH_PENDING_PLATFORM_KEY, platform);
      store.setItem(RESEARCH_PENDING_AT_KEY, String(now));
    } catch {
      /* ignore */
    }
  }
}

export type ResearchPending = {
  handle: string | null;
  autostart: boolean;
  platform: ResearchPendingPlatform;
};

const NONE: ResearchPending = { handle: null, autostart: false, platform: "instagram" };

function readFrom(store: Store, now: number): ResearchPending | null {
  const handle = store.getItem(RESEARCH_PENDING_HANDLE_KEY)?.trim() || null;
  if (!handle) return null;
  const at = Number(store.getItem(RESEARCH_PENDING_AT_KEY));
  // Older entries had no time (this tab only): treat them as fresh.
  if (Number.isFinite(at) && at > 0 && now - at > RESEARCH_PENDING_TTL_MS) return null;
  const platformRaw = store.getItem(RESEARCH_PENDING_PLATFORM_KEY);
  return {
    handle,
    autostart: store.getItem(RESEARCH_AUTOSTART_KEY) === "1",
    platform:
      platformRaw === "tiktok" || platformRaw === "youtube" || platformRaw === "instagram"
        ? platformRaw
        : "instagram",
  };
}

/** The remembered creator, without clearing it. Expired entries read as none. */
export function peekResearchPendingHandle(now = Date.now()): ResearchPending {
  for (const store of stores()) {
    try {
      const hit = readFrom(store, now);
      if (hit) return hit;
    } catch {
      /* ignore */
    }
  }
  return NONE;
}

/** Forget the remembered creator (after its research started, or on expiry). */
export function clearResearchPendingHandle(): void {
  for (const store of stores()) {
    try {
      for (const k of KEYS) store.removeItem(k);
    } catch {
      /* ignore */
    }
  }
}

/** Read-only check: is a research handle waiting from before sign-in? Does not clear it. */
export function hasResearchPendingHandle(now = Date.now()): boolean {
  return Boolean(peekResearchPendingHandle(now).handle);
}

/** Read and clear in one step. */
export function consumeResearchPendingHandle(now = Date.now()): ResearchPending {
  const pending = peekResearchPendingHandle(now);
  clearResearchPendingHandle();
  return pending;
}

/**
 * Remember the creator in a "/research?creator=…&start=1" link as soon as the
 * app loads, before any page can clean the link or onboarding can take over.
 */
export function captureResearchIntentFromUrl(
  search: string,
  parse: (s: string) => { handle: string; autostart: boolean; platform: ResearchPendingPlatform } | null
): void {
  const intent = parse(search);
  if (intent) stashResearchHandleForAfterAuth(intent.handle, intent.autostart, intent.platform);
}
