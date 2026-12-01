import { needsVideoUrlRefresh } from "@shared/mediaUrl";

export type GridPlayablePlatform = "instagram" | "tiktok";

export type ResolvedPlayableUrl = {
  url: string;
  refreshed: boolean;
};

type RefreshResult = { videoUrl: string };

/**
 * Links fetched this visit, so replaying a video skips the 4-8 s lookup.
 * Our own stored copies never expire; Instagram/TikTok links last a few
 * hours, so we reuse those for REUSE_FRESH_MS only.
 */
const REUSE_FRESH_MS = 30 * 60_000;
const freshLinks = new Map<string, { url: string; at: number }>();

function cacheKey(input: { platform: GridPlayablePlatform; shortcode?: string | null; reelId?: number; videoPageUrl?: string | null; videoUrl?: string | null }): string {
  const id = (input.shortcode ?? "").trim() || (input.reelId != null ? `r${input.reelId}` : "") || (input.videoPageUrl ?? "").trim() || (input.videoUrl ?? "").trim();
  return id ? `${input.platform}:${id}` : "";
}

export function reusableFreshLink(key: string, now = Date.now()): string | null {
  const hit = key ? freshLinks.get(key) : undefined;
  if (!hit) return null;
  if (!needsVideoUrlRefresh(hit.url) || now - hit.at < REUSE_FRESH_MS) return hit.url;
  freshLinks.delete(key);
  return null;
}

export function rememberFreshLink(key: string, url: string, now = Date.now()): void {
  if (!key || !url) return;
  freshLinks.set(key, { url, at: now });
  if (freshLinks.size > 300) freshLinks.delete(freshLinks.keys().next().value as string);
}

/** Drop a remembered link that failed to play. */
export function forgetFreshLink(url: string | null | undefined): void {
  const u = (url ?? "").trim();
  if (!u) return;
  for (const [k, v] of freshLinks) if (v.url === u) freshLinks.delete(k);
}

export function clearFreshLinksForTests(): void {
  freshLinks.clear();
}

/**
 * Decide whether a grid video can play from the URL it already has, or must
 * ask the existing Instagram / TikTok refresh procedures for a fresh one.
 * Returns null when the video cannot be played. Does not start playback.
 */
export async function resolveGridPlayableUrl(input: {
  platform: GridPlayablePlatform;
  videoUrl?: string | null;
  shortcode?: string | null;
  reelId?: number;
  videoPageUrl?: string | null;
  signal: AbortSignal;
  refreshInstagram: (
    body: { shortcode: string; reelId?: number },
    signal: AbortSignal
  ) => Promise<RefreshResult>;
  refreshTikTok: (
    body: { videoId?: number; videoPageUrl?: string },
    signal: AbortSignal
  ) => Promise<RefreshResult>;
}): Promise<ResolvedPlayableUrl | null> {
  if (input.signal.aborted) return null;
  const current = (input.videoUrl ?? "").trim();
  const code = (input.shortcode ?? "").trim();
  const pageUrl = (input.videoPageUrl ?? "").trim();

  if (input.platform === "tiktok") {
    if (input.reelId == null && !current && !pageUrl) return null;
  } else if (!code && !current) {
    return null;
  }

  if (current && !needsVideoUrlRefresh(current)) {
    return { url: current, refreshed: false };
  }
  const key = cacheKey(input);
  const reused = reusableFreshLink(key);
  if (reused) return { url: reused, refreshed: false };

  try {
    if (input.platform === "tiktok") {
      const result = await input.refreshTikTok(
        input.reelId != null ? { videoId: input.reelId } : { videoPageUrl: pageUrl || current },
        input.signal
      );
      if (input.signal.aborted) return null;
      const next = result.videoUrl.trim();
      if (!next) return null;
      rememberFreshLink(key, next);
      return { url: next, refreshed: true };
    }

    if (!code) {
      if (input.signal.aborted) return null;
      return current ? { url: current, refreshed: false } : null;
    }

    const result = await input.refreshInstagram(
      input.reelId != null ? { shortcode: code, reelId: input.reelId } : { shortcode: code },
      input.signal
    );
    if (input.signal.aborted) return null;
    const next = result.videoUrl.trim();
    if (!next) return null;
    rememberFreshLink(key, next);
    return { url: next, refreshed: true };
  } catch {
    return null;
  }
}
