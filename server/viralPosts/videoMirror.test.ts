import { describe, expect, it } from "vitest";
import { isOwnVideoCopy, postsNeedingCopy, tiktokIdFromUrl, videoCopyKey } from "./videoMirror";

describe("which videos need a copy", () => {
  it("knows our own copies", () => {
    expect(isOwnVideoCopy("https://media.spyreels.com/reel-videos/a.mp4", "https://media.spyreels.com/")).toBe(true);
    expect(isOwnVideoCopy("https://pub-1.r2.dev/reel-videos/a.mp4", "")).toBe(true);
    expect(isOwnVideoCopy("https://scontent.cdninstagram.com/a.mp4", "https://media.spyreels.com")).toBe(false);
    expect(isOwnVideoCopy(null, "")).toBe(false);
  });
  it("copies Instagram and TikTok only, skipping ones already copied", () => {
    expect(
      postsNeedingCopy([
        { id: "1", platform: "instagram", videoUrl: "https://scontent.cdninstagram.com/a.mp4" },
        { id: "2", platform: "tiktok", videoUrl: null },
        { id: "3", platform: "youtube", videoUrl: null },
        { id: "4", platform: "instagram", videoUrl: "https://pub-1.r2.dev/reel-videos/b.mp4" },
        { id: "x", platform: "tiktok", videoUrl: null },
      ])
    ).toEqual([1, 2]);
  });
});

describe("storage names", () => {
  it("Instagram shares the reel file name; TikTok is kept apart", () => {
    expect(videoCopyKey("instagram", "DAbc_1-x")).toBe("DAbc_1-x");
    expect(videoCopyKey("tiktok", "7312345678901234567")).toBe("tt_7312345678901234567");
    expect(videoCopyKey("youtube", "abc")).toBeNull();
    expect(videoCopyKey("tiktok", "  ")).toBeNull();
  });
  it("reads the TikTok video number from its link", () => {
    expect(tiktokIdFromUrl("https://www.tiktok.com/@chef/video/7312345678901234567?lang=en")).toBe("7312345678901234567");
    expect(tiktokIdFromUrl("https://www.tiktok.com/@chef")).toBeNull();
  });
});
