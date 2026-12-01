/**
 * Keep our own copy of library videos (Cloudflare R2) so Play starts at once.
 *
 * Instagram and TikTok video links expire after a few hours, so without a
 * copy every Play first asks ScrapeCreators for a fresh link (4-8 s, and a
 * credit each time; measured in production 2026-11-24..12-01). When Home or
 * Viral Videos hands out videos, we copy the ones that still use an expiring
 * link in the background, and point the library row at our copy. The next
 * time anyone sees that video, it plays straight from R2.
 *
 * Bounded: a small queue, 2 at a time, and a daily cap on fresh-link lookups
 * (VIRAL_VIDEO_MIRROR_DAILY_CAP, default 300). Never throws into the caller.
 */
import { and, eq } from "drizzle-orm";
import { isStableSpyreelsMediaUrl } from "@shared/mediaUrl";
import type { ViralPost } from "@shared/viralPosts";
import { reels, viralPostCandidates } from "../../drizzle/schema";
import { getDb } from "../db";
import { ensureReelVideoOnR2 } from "../reelVideoR2";

const CONCURRENCY = 2;
const MAX_QUEUE = 200;

/** True when the URL is our own stored copy (R2 public URL or *.r2.dev). Pure. */
export function isOwnVideoCopy(url: string | null | undefined, publicBase = process.env.CLOUDFLARE_R2_PUBLIC_URL ?? ""): boolean {
  const u = (url ?? "").trim();
  if (!u) return false;
  const base = publicBase.replace(/\/+$/, "");
  return (base !== "" && u.startsWith(base)) || isStableSpyreelsMediaUrl(u);
}

/** Storage key per video. Instagram shares the reel key (same file as research); TikTok is prefixed. Pure. */
export function videoCopyKey(platform: string, sourceId: string): string | null {
  const id = sourceId.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  if (!id) return null;
  if (platform === "instagram") return id;
  if (platform === "tiktok") return `tt_${id}`;
  return null;
}

/** Which handed-out posts still need a copy (Instagram/TikTok, not already ours). Pure. */
export function postsNeedingCopy(posts: Array<Pick<ViralPost, "id" | "platform" | "videoUrl">>): number[] {
  const ids: number[] = [];
  for (const p of posts) {
    if (p.platform !== "instagram" && p.platform !== "tiktok") continue;
    if (isOwnVideoCopy(p.videoUrl)) continue;
    const id = Number(p.id);
    if (Number.isInteger(id) && id > 0) ids.push(id);
  }
  return ids;
}

/* ---------- daily cap on fresh-link lookups (each one is a provider call) ---------- */

let capDay = "";
let lookupsToday = 0;
function dailyCap(): number {
  const n = Number(process.env.VIRAL_VIDEO_MIRROR_DAILY_CAP);
  return Number.isFinite(n) && n >= 0 ? n : 300;
}
function takeLookup(now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  if (day !== capDay) {
    capDay = day;
    lookupsToday = 0;
  }
  if (lookupsToday >= dailyCap()) return false;
  lookupsToday += 1;
  return true;
}

/* ---------- queue ---------- */

const queued = new Set<number>();
const pending: number[] = [];
let running = 0;

export function resetVideoMirrorForTests(): void {
  queued.clear();
  pending.length = 0;
  running = 0;
  capDay = "";
  lookupsToday = 0;
}

/** Queue background copies for these library rows (deduped, bounded). */
export function scheduleCandidateVideoCopies(candidateIds: number[]): void {
  for (const id of candidateIds) {
    if (queued.has(id) || pending.length >= MAX_QUEUE) continue;
    queued.add(id);
    pending.push(id);
  }
  pump();
}

/** Call wherever Home / Viral Videos hand out posts. Fire and forget. */
export function scheduleCopiesForPosts(posts: Array<Pick<ViralPost, "id" | "platform" | "videoUrl">>): void {
  try {
    scheduleCandidateVideoCopies(postsNeedingCopy(posts));
  } catch {
    /* never break the feed */
  }
}

function pump(): void {
  while (running < CONCURRENCY && pending.length > 0) {
    const id = pending.shift()!;
    running += 1;
    void copyOne(id)
      .catch(err => console.error("[videoMirror] copy failed", id, err instanceof Error ? err.message : err))
      .finally(() => {
        running -= 1;
        queued.delete(id);
        pump();
      });
  }
}

async function freshLink(platform: string, sourceId: string, sourceUrl: string): Promise<string> {
  if (!takeLookup()) return "";
  if (platform === "instagram") {
    const { fetchReelByShortcode } = await import("../instagram");
    return (await fetchReelByShortcode(sourceId))?.videoUrl?.trim() ?? "";
  }
  const { fetchTikTokVideoInfo } = await import("../tiktok");
  return (await fetchTikTokVideoInfo(sourceUrl))?.videoUrl?.trim() ?? "";
}

async function copyOne(candidateId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const [c] = await db.select().from(viralPostCandidates).where(eq(viralPostCandidates.id, candidateId)).limit(1);
  if (!c || (c.platform !== "instagram" && c.platform !== "tiktok")) return;
  if (isOwnVideoCopy(c.videoUrl)) return;
  const key = videoCopyKey(c.platform, c.sourceId);
  if (!key) return;

  // 1) The stored link may still work (it lasts a few hours): try it first, free.
  let copy = "";
  const current = (c.videoUrl ?? "").trim();
  if (current) copy = (await ensureReelVideoOnR2(key, current)).trim();
  // 2) Expired or missing: one fresh-link lookup (counts toward the daily cap).
  if (!isOwnVideoCopy(copy)) {
    const fresh = await freshLink(c.platform, c.sourceId, c.sourceUrl);
    if (fresh) copy = (await ensureReelVideoOnR2(key, fresh)).trim();
  }
  if (!isOwnVideoCopy(copy)) return;
  await saveCopy(candidateId, c.mirroredReelId ?? null, copy);
}

/** Point the library row (and its mirror reel, if any) at our copy. */
export async function saveCopy(candidateId: number, mirroredReelId: number | null, copyUrl: string): Promise<void> {
  const db = await getDb();
  if (!db || !isOwnVideoCopy(copyUrl)) return;
  await db.update(viralPostCandidates).set({ videoUrl: copyUrl }).where(eq(viralPostCandidates.id, candidateId));
  if (mirroredReelId != null && mirroredReelId > 0) {
    await db.update(reels).set({ videoUrl: copyUrl }).where(eq(reels.id, mirroredReelId));
  }
}

/** TikTok video number from a page link (".../video/7312345678901234567"). Pure. */
export function tiktokIdFromUrl(url: string | null | undefined): string | null {
  const m = /\/video\/(\d{6,})/.exec(url ?? "");
  return m ? m[1] : null;
}

/**
 * After a Play had to fetch a fresh link (refreshVideoUrl), copy that video
 * using the link we just got (no extra lookup), so the next Play by anyone
 * is instant. Matches the library row by platform + video id.
 */
export function scheduleCopyAfterRefresh(args: { platform: "instagram" | "tiktok"; sourceId: string | null; freshUrl: string }): void {
  const sid = (args.sourceId ?? "").trim();
  const fresh = args.freshUrl.trim();
  if (!sid || !fresh) return;
  void (async () => {
    const db = await getDb();
    if (!db) return;
    const [c] = await db
      .select({ id: viralPostCandidates.id, videoUrl: viralPostCandidates.videoUrl, mirroredReelId: viralPostCandidates.mirroredReelId })
      .from(viralPostCandidates)
      .where(and(eq(viralPostCandidates.platform, args.platform), eq(viralPostCandidates.sourceId, sid)))
      .limit(1);
    if (!c || isOwnVideoCopy(c.videoUrl)) return;
    const key = videoCopyKey(args.platform, sid);
    if (!key) return;
    const copy = (await ensureReelVideoOnR2(key, fresh)).trim();
    if (isOwnVideoCopy(copy)) await saveCopy(c.id, c.mirroredReelId ?? null, copy);
  })().catch(err => console.error("[videoMirror] copy after refresh failed", err instanceof Error ? err.message : err));
}
