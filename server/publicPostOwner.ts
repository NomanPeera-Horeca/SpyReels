/**
 * Free Viral Finder: someone pasted a link to one Instagram video instead of a
 * creator (Figma "C", approved 2026-12-02). Find who posted it so the page can
 * show the usual creator preview.
 *
 * Order: our own library (free) → one provider lookup, capped per day
 * (PUBLIC_POST_OWNER_DAILY_CAP, default 200) and cached per shortcode.
 */
import { eq } from "drizzle-orm";
import { reels, viralPostCandidates } from "../drizzle/schema";
import { getDb } from "./db";
import { isValidInstagramHandleNormalized, normalizeInstagramHandle } from "@shared/instagramHandle";

export type PostOwnerResult = { found: true; username: string } | { found: false };

const FOUND_CACHE_MS = 24 * 60 * 60_000;
/** Misses are kept shorter: tomorrow's provider budget may still find them. */
const MISS_CACHE_MS = 60 * 60_000;
const cache = new Map<string, { at: number; result: PostOwnerResult }>();
let capDay = "";
let lookupsToday = 0;

export function resetPublicPostOwnerForTests(): void {
  cache.clear();
  capDay = "";
  lookupsToday = 0;
}

function dailyCap(): number {
  const n = Number(process.env.PUBLIC_POST_OWNER_DAILY_CAP);
  return Number.isFinite(n) && n >= 0 ? n : 200;
}

/** Take one provider lookup from today's budget. Pure apart from the counter. */
export function takeProviderLookup(now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  if (day !== capDay) {
    capDay = day;
    lookupsToday = 0;
  }
  if (lookupsToday >= dailyCap()) return false;
  lookupsToday += 1;
  return true;
}

/** A usable handle from a provider/library value, else null. Pure. */
export function cleanOwnerHandle(raw: string | null | undefined): string | null {
  const h = normalizeInstagramHandle(raw ?? "");
  return h && isValidInstagramHandleNormalized(h) ? h : null;
}

async function fromLibrary(shortcode: string): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const [c] = await db
    .select({ handle: viralPostCandidates.creatorHandle })
    .from(viralPostCandidates)
    .where(eq(viralPostCandidates.sourceId, shortcode))
    .limit(1);
  const fromCandidate = cleanOwnerHandle(c?.handle);
  if (fromCandidate) return fromCandidate;
  const [r] = await db
    .select({ handle: reels.ownerUsername })
    .from(reels)
    .where(eq(reels.shortcode, shortcode))
    .limit(1);
  return cleanOwnerHandle(r?.handle);
}

export async function findInstagramPostOwner(
  shortcode: string,
  deps: {
    library?: (code: string) => Promise<string | null>;
    provider?: (code: string) => Promise<string | null>;
  } = {}
): Promise<PostOwnerResult> {
  const code = shortcode.trim();
  if (!/^[A-Za-z0-9_-]{5,64}$/.test(code)) return { found: false };
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < (hit.result.found ? FOUND_CACHE_MS : MISS_CACHE_MS)) return hit.result;

  const library = deps.library ?? fromLibrary;
  const provider =
    deps.provider ??
    (async (c: string) => {
      const { fetchReelByShortcode } = await import("./instagram");
      return cleanOwnerHandle((await fetchReelByShortcode(c))?.ownerUsername);
    });

  let username = await library(code).catch(() => null);
  if (!username && takeProviderLookup()) username = await provider(code).catch(() => null);
  const result: PostOwnerResult = username ? { found: true, username } : { found: false };
  cache.set(code, { at: Date.now(), result });
  if (cache.size > 5000) cache.delete(cache.keys().next().value as string);
  return result;
}
