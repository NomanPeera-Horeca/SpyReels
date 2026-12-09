import { afterEach, describe, expect, it, vi } from "vitest";
import { dropNoSpeechPosts, hideNoSpeechOn, withoutNoSpeech } from "./speechFilter";

const posts = [
  { platform: "instagram", sourceId: "A1", title: "talks" },
  { platform: "instagram", sourceId: "B2", title: "music only" },
  { platform: "tiktok", sourceId: "B2", title: "same id, other platform" },
];

afterEach(() => {
  delete process.env.VIRAL_HIDE_NO_SPEECH;
});

describe("hiding videos with no speech", () => {
  it("is off by default and then changes nothing", async () => {
    expect(hideNoSpeechOn()).toBe(false);
    const find = vi.fn();
    expect(await dropNoSpeechPosts(posts, { find })).toEqual(posts);
    expect(find).not.toHaveBeenCalled();
  });

  it("drops only videos confirmed as no-speech, matching the platform", async () => {
    process.env.VIRAL_HIDE_NO_SPEECH = "on";
    const find = vi.fn(async () => new Set(["instagram:B2"]));
    const kept = await dropNoSpeechPosts(posts, { find });
    expect(kept.map(p => p.title)).toEqual(["talks", "same id, other platform"]);
  });

  it("keeps everything when nothing is known", () => {
    expect(withoutNoSpeech(posts, new Set())).toEqual(posts);
  });
});
