import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scrapeTikTokVideos } from "./tiktok";

/**
 * QUIET_ACCOUNT_EARLY_STOP: Dec 17 job 1241 (@… with no posts in 30 days)
 * paged 52 times for 5 minutes to show 10 old videos. With the switch on it
 * stops once it has enough older videos and two pages with nothing recent.
 */
const DAY = 24 * 60 * 60;
const nowSec = Math.floor(Date.now() / 1000);

function oldVideos(page: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    aweme_id: `p${page}-${i}`,
    create_time: nowSec - (90 + page * 10 + i) * DAY,
    desc: "old",
    statistics: { play_count: 100 },
  }));
}

function fakeProvider(totalPages: number) {
  const videoCalls: number[] = [];
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/v1/tiktok/profile")) {
      return new Response(
        JSON.stringify({ user: { id: "1", uniqueId: "quiet" }, statsV2: { followerCount: 3000 } }),
        { status: 200 }
      );
    }
    const cursor = Number(url.searchParams.get("max_cursor") ?? "0");
    const page = cursor === 0 ? 1 : cursor;
    videoCalls.push(page);
    return new Response(
      JSON.stringify({
        aweme_list: oldVideos(page, 10),
        has_more: page < totalPages ? 1 : 0,
        max_cursor: page + 1,
      }),
      { status: 200 }
    );
  });
  return { fetchMock, videoCalls };
}

describe("scrapeTikTokVideos on an account with no recent posts", () => {
  beforeEach(() => {
    vi.stubEnv("SCRAPECREATORS_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("switch off: keeps paging through every older page (today's behaviour)", async () => {
    const { fetchMock, videoCalls } = fakeProvider(4);
    vi.stubGlobal("fetch", fetchMock);
    const sinceDate = new Date(Date.now() - 30 * DAY * 1000);
    const result = await scrapeTikTokVideos("quiet", undefined, { sinceDate });
    expect(videoCalls).toEqual([1, 2, 3, 4]);
    expect(result.videos).toHaveLength(10);
  }, 20_000);

  it("switch on: stops after two empty pages once 10 older videos are held", async () => {
    vi.stubEnv("QUIET_ACCOUNT_EARLY_STOP", "on");
    const { fetchMock, videoCalls } = fakeProvider(50);
    vi.stubGlobal("fetch", fetchMock);
    const sinceDate = new Date(Date.now() - 30 * DAY * 1000);
    const result = await scrapeTikTokVideos("quiet", undefined, { sinceDate });
    expect(videoCalls).toEqual([1, 2]);
    expect(result.videos).toHaveLength(10);
    expect(result.videos.every((v) => v.outsideSpyWindow)).toBe(true);
  }, 20_000);
});
