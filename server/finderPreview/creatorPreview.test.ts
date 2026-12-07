import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ getDb: vi.fn(async () => null) }));
vi.mock("../instagram", () => ({ scrapeReels: vi.fn() }));
vi.mock("../tiktok", () => ({ scrapeTikTokVideos: vi.fn() }));
vi.mock("../youtube", () => ({ scrapeYouTubeShorts: vi.fn() }));
vi.mock("../reelThumbnailR2", () => ({ ensureReelThumbnailOnR2: vi.fn() }));
vi.mock("../tiktokThumbnailR2", () => ({ ensureTiktokThumbnailOnR2: vi.fn() }));

import {
  dailyLookupsPerVisitor,
  engagementPercent,
  finderPreviewOn,
  finderSimpleSignupOn,
  loadCreatorPreview,
  resetCreatorPreviewForTests,
  splitTopVideos,
  takeLookup,
  type CreatorPreviewDeps,
  type RawVideo,
} from "./creatorPreview";

function video(id: string, views: number): RawVideo {
  return { id, caption: `Video ${id}`, thumbnailUrl: `https://cdn/${id}.jpg`, viewCount: views, likeCount: 10, commentCount: 0 };
}

const thirty = Array.from({ length: 30 }, (_, i) => video(`v${i}`, (i + 1) * 1000));

function deps(over: Partial<CreatorPreviewDeps> = {}): CreatorPreviewDeps {
  return {
    fromRecentResearch: vi.fn(async () => []),
    fromProvider: vi.fn(async () => thirty),
    durable: vi.fn(async p => p),
    ...over,
  };
}

const ON = { FINDER_PREVIEW: "on" };

describe("finder preview before sign-up", () => {
  beforeEach(() => resetCreatorPreviewForTests());

  it("is off unless switched on, and reports the sign-up box switch", async () => {
    expect(finderPreviewOn({})).toBe(false);
    expect(finderPreviewOn({ FINDER_PREVIEW: " ON " })).toBe(true);
    expect(finderSimpleSignupOn({ FINDER_SIMPLE_SIGNUP: "on" })).toBe(true);
    const d = deps();
    expect(await loadCreatorPreview({ platform: "instagram", handle: "chefana", ip: "1" }, { FINDER_SIMPLE_SIGNUP: "on" }, d)).toEqual({
      status: "off",
      simpleSignup: true,
    });
    expect(d.fromProvider).not.toHaveBeenCalled();
  });

  it("shows the top 3 by views and blurs the next 3", () => {
    const split = splitTopVideos([...thirty, video("v29", 1)]);
    expect(split.totalCount).toBe(30);
    expect(split.visible.map(v => v.id)).toEqual(["v29", "v28", "v27"]);
    expect(split.locked.map(v => v.id)).toEqual(["v26", "v25", "v24"]);
    expect(split.locked[0]).not.toHaveProperty("caption");
    expect(engagementPercent({ viewCount: 1000, likeCount: 45, commentCount: 5 })).toBe(5);
    expect(engagementPercent({ viewCount: 0, likeCount: 4, commentCount: 0 })).toBe(0);
  });

  it("reuses recent research without spending a lookup", async () => {
    const d = deps({ fromRecentResearch: vi.fn(async () => thirty.slice(0, 5)) });
    const answer = await loadCreatorPreview({ platform: "tiktok", handle: "@ChefAna", ip: "1" }, ON, d);
    expect(answer).toMatchObject({ status: "ok", handle: "chefana", source: "research", totalCount: 5 });
    expect(d.fromProvider).not.toHaveBeenCalled();
  });

  it("allows 3 new lookups per visitor per day, then falls back", async () => {
    const d = deps();
    for (const h of ["a1", "a2", "a3"]) {
      expect((await loadCreatorPreview({ platform: "instagram", handle: h, ip: "9" }, ON, d)).status).toBe("ok");
    }
    expect((await loadCreatorPreview({ platform: "instagram", handle: "a4", ip: "9" }, ON, d)).status).toBe("limit");
    // Someone else still can; and a creator already looked up is free.
    expect((await loadCreatorPreview({ platform: "instagram", handle: "a4", ip: "8" }, ON, d)).status).toBe("ok");
    expect(await loadCreatorPreview({ platform: "instagram", handle: "a1", ip: "9" }, ON, d)).toMatchObject({ status: "ok", source: "cache" });
    expect(d.fromProvider).toHaveBeenCalledTimes(4);
  });

  it("caps lookups across everyone too", () => {
    const env = { FINDER_PREVIEW_GLOBAL_DAILY: "2" };
    expect(takeLookup("a", env)).toBe(true);
    expect(takeLookup("b", env)).toBe(true);
    expect(takeLookup("c", env)).toBe(false);
    expect(dailyLookupsPerVisitor({ FINDER_PREVIEW_DAILY_LOOKUPS: "99" })).toBe(20);
  });

  it("falls back on private or missing creators and remembers it", async () => {
    const d = deps({ fromProvider: vi.fn(async () => { throw new Error("The account is private"); }) });
    expect((await loadCreatorPreview({ platform: "instagram", handle: "secret", ip: "1" }, ON, d)).status).toBe("unavailable");
    expect((await loadCreatorPreview({ platform: "instagram", handle: "secret", ip: "1" }, ON, d)).status).toBe("empty");
    expect(d.fromProvider).toHaveBeenCalledTimes(1);
    expect((await loadCreatorPreview({ platform: "instagram", handle: "bad handle!", ip: "1" }, ON, d)).status).toBe("invalid");
  });
});
