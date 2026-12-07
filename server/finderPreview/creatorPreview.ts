/**
 * Free finder: show a creator's top videos before sign-up (Figma page 23,
 * "#1", approved 2026-12-07). Off unless FINDER_PREVIEW=on.
 *
 * Someone types any public creator on the Instagram, TikTok or YouTube finder.
 * We show that creator's 3 most-viewed videos, plus a few blurred ones and a
 * "sign up free to see all N" card. Cost guard:
 * - a research of the same creator from the last 14 days is reused (free);
 * - otherwise one small provider lookup (about 30 videos), at most
 *   FINDER_PREVIEW_DAILY_LOOKUPS (default 3) new lookups per visitor (IP) per
 *   day and FINDER_PREVIEW_GLOBAL_DAILY (default 300) across everyone;
 * - answers are kept in memory for 6 hours, so repeat searches are free.
 * When a guard says no, the caller falls back to today's flow (sign-up box).
 *
 * Only public video metadata goes out: caption, views, engagement and a
 * thumbnail. No video URLs, transcripts or anything user-written.
 */
import { scrapeReels } from "../instagram";
import { scrapeTikTokVideos } from "../tiktok";
import { scrapeYouTubeShorts } from "../youtube";
import { ensureReelThumbnailOnR2 } from "../reelThumbnailR2";
import { ensureTiktokThumbnailOnR2 } from "../tiktokThumbnailR2";
import { getDb } from "../db";
import { recentResearchJobId, type ResearchPlatform } from "../research/recentResearchSeed";
import { reels, tiktokVideos, youtubeVideos } from "../../drizzle/schema";
import { desc, eq } from "drizzle-orm";
import {
  isValidInstagramHandleNormalized,
  isValidTikTokHandleNormalized,
  isValidYouTubeHandleNormalized,
  normalizeInstagramHandle,
  normalizeTikTokHandle,
  normalizeYouTubeHandle,
} from "@shared/socialHandles";

type Env = Record<string, string | undefined>;

export function finderPreviewOn(env: Env = process.env): boolean {
  return (env.FINDER_PREVIEW ?? "").trim().toLowerCase() === "on";
}

/** The simpler sign-up box (Figma page 23, "#3"). Off unless FINDER_SIMPLE_SIGNUP=on. */
export function finderSimpleSignupOn(env: Env = process.env): boolean {
  return (env.FINDER_SIMPLE_SIGNUP ?? "").trim().toLowerCase() === "on";
}

function intEnv(raw: string | undefined, fallback: number, max: number): number {
  const n = Number.parseInt((raw ?? "").trim(), 10);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, max);
}

export function dailyLookupsPerVisitor(env: Env = process.env): number {
  return intEnv(env.FINDER_PREVIEW_DAILY_LOOKUPS, 3, 20);
}

export function dailyLookupsOverall(env: Env = process.env): number {
  return intEnv(env.FINDER_PREVIEW_GLOBAL_DAILY, 300, 5_000);
}

export const PREVIEW_VISIBLE = 3;
export const PREVIEW_LOCKED = 3;
const LIVE_LOOKUP_MAX_VIDEOS = 30;
const LIVE_LOOKUP_TIMEOUT_MS = 25_000;
const LIVE_LOOKUP_WINDOW_DAYS = 90;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EMPTY_CACHE_TTL_MS = 15 * 60 * 1000;

export type PreviewVideo = {
  id: string;
  caption: string;
  thumbnailUrl: string | null;
  viewCount: number;
  engagementRate: number;
};

export type CreatorPreview = {
  status: "ok";
  platform: ResearchPlatform;
  handle: string;
  totalCount: number;
  visible: PreviewVideo[];
  locked: Array<{ id: string; thumbnailUrl: string | null }>;
  source: "cache" | "research" | "live";
};

export type CreatorPreviewAnswer =
  | (CreatorPreview & { simpleSignup: boolean })
  | {
      status: "off" | "limit" | "invalid" | "empty" | "unavailable";
      simpleSignup: boolean;
    };

/** One video as the provider or a research row gives it. */
export type RawVideo = {
  id: string;
  caption: string | null;
  thumbnailUrl: string | null;
  viewCount: number;
  likeCount: number;
  commentCount: number;
};

export function engagementPercent(v: Pick<RawVideo, "viewCount" | "likeCount" | "commentCount">): number {
  if (!v.viewCount || v.viewCount <= 0) return 0;
  return Math.round(((v.likeCount + v.commentCount) / v.viewCount) * 1000) / 10;
}

/** Top videos by views, split into visible and blurred. Pure; exported for tests. */
export function splitTopVideos(
  videos: RawVideo[]
): { totalCount: number; visible: PreviewVideo[]; locked: Array<{ id: string; thumbnailUrl: string | null }> } {
  const seen = new Set<string>();
  const unique = videos.filter(v => {
    if (!v.id || seen.has(v.id)) return false;
    seen.add(v.id);
    return true;
  });
  const sorted = [...unique].sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0));
  return {
    totalCount: sorted.length,
    visible: sorted.slice(0, PREVIEW_VISIBLE).map(v => ({
      id: v.id,
      caption: (v.caption ?? "").replace(/\s+/g, " ").trim().slice(0, 220),
      thumbnailUrl: v.thumbnailUrl || null,
      viewCount: v.viewCount ?? 0,
      engagementRate: engagementPercent(v),
    })),
    locked: sorted.slice(PREVIEW_VISIBLE, PREVIEW_VISIBLE + PREVIEW_LOCKED).map(v => ({
      id: v.id,
      thumbnailUrl: v.thumbnailUrl || null,
    })),
  };
}

export function normalizePreviewHandle(platform: ResearchPlatform, raw: string): string | null {
  if (platform === "instagram") {
    const h = normalizeInstagramHandle(raw);
    return isValidInstagramHandleNormalized(h) ? h : null;
  }
  if (platform === "tiktok") {
    const h = normalizeTikTokHandle(raw);
    return isValidTikTokHandleNormalized(h) ? h : null;
  }
  const h = normalizeYouTubeHandle(raw);
  return isValidYouTubeHandleNormalized(h) ? h : null;
}

/* ---------------- guards (process-local, same trade-off as publicRateLimit) ---------------- */

const answerCache = new Map<string, { expiresAt: number; preview: CreatorPreview | null }>();
const visitorLookups = new Map<string, { day: string; count: number }>();
let overall = { day: "", count: 0 };

function today(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function readCachedPreview(key: string, now = Date.now()): CreatorPreview | null | undefined {
  const hit = answerCache.get(key);
  if (!hit) return undefined;
  if (now > hit.expiresAt) {
    answerCache.delete(key);
    return undefined;
  }
  return hit.preview;
}

function writeCachedPreview(key: string, preview: CreatorPreview | null, now = Date.now()): void {
  if (answerCache.size > 5_000) answerCache.clear();
  answerCache.set(key, { expiresAt: now + (preview ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS), preview });
}

/** Spend one new provider lookup for this visitor. False when today's allowance is used up. */
export function takeLookup(ip: string, env: Env = process.env, now = Date.now()): boolean {
  const day = today(now);
  if (overall.day !== day) overall = { day, count: 0 };
  if (overall.count >= dailyLookupsOverall(env)) return false;
  const mine = visitorLookups.get(ip);
  const count = mine && mine.day === day ? mine.count : 0;
  if (count >= dailyLookupsPerVisitor(env)) return false;
  if (visitorLookups.size > 20_000) visitorLookups.clear();
  visitorLookups.set(ip, { day, count: count + 1 });
  overall.count += 1;
  return true;
}

export function resetCreatorPreviewForTests(): void {
  answerCache.clear();
  visitorLookups.clear();
  overall = { day: "", count: 0 };
}

/* ---------------- data ---------------- */

async function fromRecentResearch(platform: ResearchPlatform, handle: string): Promise<RawVideo[]> {
  const db = await getDb();
  if (!db) return [];
  const jobId = await recentResearchJobId(db, platform, handle);
  if (jobId == null) return [];
  if (platform === "instagram") {
    const rows = await db
      .select({ id: reels.shortcode, caption: reels.caption, thumbnailUrl: reels.thumbnailUrl, viewCount: reels.viewCount, likeCount: reels.likeCount, commentCount: reels.commentCount })
      .from(reels)
      .where(eq(reels.jobId, jobId))
      .orderBy(desc(reels.viewCount))
      .limit(500);
    return rows;
  }
  if (platform === "tiktok") {
    return db
      .select({ id: tiktokVideos.awemeId, caption: tiktokVideos.caption, thumbnailUrl: tiktokVideos.thumbnailUrl, viewCount: tiktokVideos.viewCount, likeCount: tiktokVideos.likeCount, commentCount: tiktokVideos.commentCount })
      .from(tiktokVideos)
      .where(eq(tiktokVideos.jobId, jobId))
      .orderBy(desc(tiktokVideos.viewCount))
      .limit(500);
  }
  return db
    .select({ id: youtubeVideos.videoId, caption: youtubeVideos.title, thumbnailUrl: youtubeVideos.thumbnailUrl, viewCount: youtubeVideos.viewCount, likeCount: youtubeVideos.likeCount, commentCount: youtubeVideos.commentCount })
    .from(youtubeVideos)
    .where(eq(youtubeVideos.jobId, jobId))
    .orderBy(desc(youtubeVideos.viewCount))
    .limit(500);
}

async function fromProvider(platform: ResearchPlatform, handle: string): Promise<RawVideo[]> {
  const options = { maxVideos: LIVE_LOOKUP_MAX_VIDEOS, timeoutMs: LIVE_LOOKUP_TIMEOUT_MS };
  if (platform === "instagram") {
    const result = await scrapeReels(handle, LIVE_LOOKUP_WINDOW_DAYS, undefined, { maxReels: LIVE_LOOKUP_MAX_VIDEOS, timeoutMs: LIVE_LOOKUP_TIMEOUT_MS });
    return result.reels.map(r => ({ id: r.shortcode, caption: r.caption, thumbnailUrl: r.thumbnailUrl, viewCount: r.viewCount, likeCount: r.likeCount, commentCount: r.commentCount }));
  }
  const since = new Date(Date.now() - LIVE_LOOKUP_WINDOW_DAYS * 86_400_000);
  if (platform === "tiktok") {
    const result = await scrapeTikTokVideos(handle, undefined, { ...options, sinceDate: since });
    return result.videos.map(v => ({ id: v.awemeId, caption: v.caption, thumbnailUrl: v.thumbnailUrl, viewCount: v.viewCount, likeCount: v.likeCount, commentCount: v.commentCount }));
  }
  const result = await scrapeYouTubeShorts(handle, undefined, { ...options, sinceDate: since });
  return result.videos.map(v => ({ id: v.videoId, caption: v.title, thumbnailUrl: v.thumbnailUrl, viewCount: v.viewCount, likeCount: v.likeCount, commentCount: v.commentCount }));
}

/** Instagram and TikTok thumbnails expire or block other sites; copy the ones we show to our storage. */
async function durableThumb(platform: ResearchPlatform, id: string, url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    if (platform === "instagram") return (await ensureReelThumbnailOnR2(id, url)) || null;
    if (platform === "tiktok") return (await ensureTiktokThumbnailOnR2(id, url)) || null;
  } catch {
    /* keep the original link */
  }
  return url;
}

async function withDurableThumbs(preview: CreatorPreview): Promise<CreatorPreview> {
  const visible = await Promise.all(
    preview.visible.map(async v => ({ ...v, thumbnailUrl: await durableThumb(preview.platform, v.id, v.thumbnailUrl) }))
  );
  const locked = await Promise.all(
    preview.locked.map(async v => ({ ...v, thumbnailUrl: await durableThumb(preview.platform, v.id, v.thumbnailUrl) }))
  );
  return { ...preview, visible, locked };
}

export type CreatorPreviewDeps = {
  fromRecentResearch: (platform: ResearchPlatform, handle: string) => Promise<RawVideo[]>;
  fromProvider: (platform: ResearchPlatform, handle: string) => Promise<RawVideo[]>;
  durable: (preview: CreatorPreview) => Promise<CreatorPreview>;
};

const realDeps: CreatorPreviewDeps = { fromRecentResearch, fromProvider, durable: withDurableThumbs };

/** Answer for the finder page. Never throws. */
export async function loadCreatorPreview(
  args: { platform: ResearchPlatform; handle: string; ip: string },
  env: Env = process.env,
  deps: CreatorPreviewDeps = realDeps
): Promise<CreatorPreviewAnswer> {
  const simpleSignup = finderSimpleSignupOn(env);
  if (!finderPreviewOn(env)) return { status: "off", simpleSignup };
  const handle = normalizePreviewHandle(args.platform, args.handle);
  if (!handle) return { status: "invalid", simpleSignup };

  const key = `${args.platform}:${handle}`;
  const cached = readCachedPreview(key);
  if (cached === null) return { status: "empty", simpleSignup };
  if (cached) return { ...cached, source: "cache", simpleSignup };

  try {
    let source: CreatorPreview["source"] = "research";
    let videos = await deps.fromRecentResearch(args.platform, handle);
    if (videos.length === 0) {
      if (!takeLookup(args.ip, env)) {
        console.info("[finderPreview] limit", { platform: args.platform });
        return { status: "limit", simpleSignup };
      }
      source = "live";
      videos = await deps.fromProvider(args.platform, handle);
    }
    const split = splitTopVideos(videos);
    if (split.visible.length === 0) {
      writeCachedPreview(key, null);
      console.info("[finderPreview] empty", { platform: args.platform, source });
      return { status: "empty", simpleSignup };
    }
    const preview = await deps.durable({ status: "ok", platform: args.platform, handle, source, ...split });
    writeCachedPreview(key, preview);
    console.info("[finderPreview] shown", { platform: args.platform, source, total: preview.totalCount });
    return { ...preview, simpleSignup };
  } catch (err) {
    // Private, missing or provider trouble: the page falls back to the sign-up box.
    console.warn("[finderPreview] unavailable", {
      platform: args.platform,
      error: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
    });
    writeCachedPreview(key, null);
    return { status: "unavailable", simpleSignup };
  }
}
