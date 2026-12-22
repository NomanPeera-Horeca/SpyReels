/**
 * The platform a person arrived for (RESEARCH_PLATFORM_CARRY, off by default).
 *
 * A visitor on the YouTube Shorts finder who signs up from the header goes
 * through onboarding and lands back on the app home; when they then open
 * research it showed Instagram (Dec 18 replay). We remember the platform from
 * the first `?platform=` link the app sees and use it as research's default.
 * Writing is harmless; only reading is behind the switch.
 */

export type EntryPlatform = "instagram" | "tiktok" | "youtube";

export const ENTRY_PLATFORM_KEY = "spyreels:entry_platform";
export const ENTRY_PLATFORM_AT_KEY = "spyreels:entry_platform_at";
/** One day: long enough to cover sign-up and onboarding, short enough not to stick. */
export const ENTRY_PLATFORM_TTL_MS = 24 * 60 * 60 * 1000;

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStore(): Store | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function parseEntryPlatform(value: string | null | undefined): EntryPlatform | null {
  return value === "instagram" || value === "tiktok" || value === "youtube" ? value : null;
}

/** Remember `?platform=` from a link, if it names one. Never throws. */
export function rememberEntryPlatform(search: string, store: Store | null = defaultStore(), now = Date.now()): void {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const platform = parseEntryPlatform(params.get("platform"));
  if (!platform || !store) return;
  try {
    store.setItem(ENTRY_PLATFORM_KEY, platform);
    store.setItem(ENTRY_PLATFORM_AT_KEY, String(now));
  } catch {
    /* storage blocked */
  }
}

/** The remembered platform, or null if none / expired. Never throws. */
export function readEntryPlatform(store: Store | null = defaultStore(), now = Date.now()): EntryPlatform | null {
  if (!store) return null;
  try {
    const platform = parseEntryPlatform(store.getItem(ENTRY_PLATFORM_KEY));
    const at = Number(store.getItem(ENTRY_PLATFORM_AT_KEY));
    if (!platform || !Number.isFinite(at) || at <= 0 || now - at > ENTRY_PLATFORM_TTL_MS) return null;
    return platform;
  } catch {
    return null;
  }
}

/**
 * Research's starting tab: an explicit `?platform=` link wins, then a creator
 * handed over from a free tool, then (switch on) the remembered entry platform.
 */
export function defaultResearchPlatform(args: {
  urlPlatform: string | null;
  handoffPlatform: EntryPlatform | null;
  entryPlatform: EntryPlatform | null;
  carryOn: boolean;
}): EntryPlatform {
  return (
    parseEntryPlatform(args.urlPlatform) ??
    args.handoffPlatform ??
    (args.carryOn ? args.entryPlatform : null) ??
    "instagram"
  );
}
