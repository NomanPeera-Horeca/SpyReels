import { isViralPostsYoutubeEnabled } from "./featureFlag";
import type { ViralDailyFeedResponse } from "@shared/viralPosts";

/** A cached daily feed from the old pipeline that should be rebuilt once. */
export function shouldRegenerateStaleV1Feed(
  feed: ViralDailyFeedResponse,
  opts: { youtubeEnabled?: boolean } = {}
): boolean {
  if (!feed.fromCache || feed.items.length === 0) return false;
  // YouTube in a feed only marks an old (v1) feed while YouTube is switched off.
  // With it on, today's own feeds include YouTube, and this rule rebuilt the
  // feed on every visit (about 2.5s each, and a new feed row every time).
  const youtubeEnabled = opts.youtubeEnabled ?? isViralPostsYoutubeEnabled;
  if (!youtubeEnabled && feed.items.some((post) => post.platform === "youtube")) return true;

  const creatorCounts = new Map<string, number>();
  for (const post of feed.items) {
    const key = (post.creatorId || post.creatorHandle || "")
      .toLowerCase()
      .replace(/^@/, "");
    if (!key) continue;
    const count = (creatorCounts.get(key) ?? 0) + 1;
    creatorCounts.set(key, count);
    if (count > 2) return true;
  }

  return feed.items.some((post) => {
    const views = post.views ?? 0;
    const isAccelerating =
      post.trendStatus === "breaking-out" || post.trendStatus === "rising-fast";
    return views > 0 && views < 500 && !isAccelerating;
  });
}

