import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearFreshLinksForTests, forgetFreshLink, resolveGridPlayableUrl } from "./resolveGridPlayableUrl";

const CDN = "https://scontent.cdninstagram.com/v/abc.mp4?oe=1";
const R2 = "https://pub-x.r2.dev/reel-videos/abc.mp4";

function run(refreshed: string, extra: Partial<Parameters<typeof resolveGridPlayableUrl>[0]> = {}) {
  const refreshInstagram = vi.fn(async () => ({ videoUrl: refreshed }));
  const refreshTikTok = vi.fn(async () => ({ videoUrl: refreshed }));
  const p = resolveGridPlayableUrl({
    platform: "instagram",
    videoUrl: CDN,
    shortcode: "abc",
    signal: new AbortController().signal,
    refreshInstagram,
    refreshTikTok,
    ...extra,
  });
  return { p, refreshInstagram, refreshTikTok };
}

describe("replaying a video in the same visit", () => {
  beforeEach(() => clearFreshLinksForTests());

  it("plays our stored copy straight away", async () => {
    const { p, refreshInstagram } = run("x", { videoUrl: R2 });
    expect(await p).toEqual({ url: R2, refreshed: false });
    expect(refreshInstagram).not.toHaveBeenCalled();
  });

  it("asks for a fresh link once, then reuses it", async () => {
    const first = run("https://scontent.cdninstagram.com/fresh.mp4");
    expect((await first.p)?.refreshed).toBe(true);
    const second = run("never");
    expect(await second.p).toEqual({ url: "https://scontent.cdninstagram.com/fresh.mp4", refreshed: false });
    expect(second.refreshInstagram).not.toHaveBeenCalled();
  });

  it("asks again when the remembered link failed to play", async () => {
    await run("https://scontent.cdninstagram.com/fresh.mp4").p;
    forgetFreshLink("https://scontent.cdninstagram.com/fresh.mp4");
    const again = run("https://scontent.cdninstagram.com/fresh2.mp4");
    expect((await again.p)?.url).toBe("https://scontent.cdninstagram.com/fresh2.mp4");
    expect(again.refreshInstagram).toHaveBeenCalledTimes(1);
  });

  it("keeps TikTok videos apart by their page", async () => {
    await run("https://v16.tiktokcdn.com/a.mp4", { platform: "tiktok", shortcode: null, videoUrl: null, videoPageUrl: "https://www.tiktok.com/@a/video/111111" }).p;
    const other = run("https://v16.tiktokcdn.com/b.mp4", { platform: "tiktok", shortcode: null, videoUrl: null, videoPageUrl: "https://www.tiktok.com/@a/video/222222" });
    expect((await other.p)?.url).toBe("https://v16.tiktokcdn.com/b.mp4");
  });
});
