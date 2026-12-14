import { describe, expect, it, vi } from "vitest";

vi.mock("./featureFlag", () => ({ isViralPostsYoutubeEnabled: true }));

import { shouldRegenerateStaleV1Feed } from "./staleFeed";
import type { ViralDailyFeedResponse } from "@shared/viralPosts";

const post = (platform: string, handle: string, views = 50_000) =>
  ({ platform, creatorHandle: handle, creatorId: handle, views, trendStatus: null }) as never;
const feed = (items: unknown[]) => ({ fromCache: true, items }) as unknown as ViralDailyFeedResponse;

describe("shouldRegenerateStaleV1Feed", () => {
  it("keeps a current feed that includes YouTube when YouTube is on", () => {
    expect(shouldRegenerateStaleV1Feed(feed([post("instagram", "a"), post("youtube", "b")]))).toBe(false);
  });

  it("still rebuilds a YouTube feed when YouTube is off", () => {
    expect(shouldRegenerateStaleV1Feed(feed([post("youtube", "b")]), { youtubeEnabled: false })).toBe(true);
  });

  it("still rebuilds feeds with one creator three times or near-zero views", () => {
    expect(shouldRegenerateStaleV1Feed(feed([post("instagram", "a"), post("instagram", "a"), post("instagram", "a")]))).toBe(true);
    expect(shouldRegenerateStaleV1Feed(feed([post("instagram", "a", 120)]))).toBe(true);
  });
});
