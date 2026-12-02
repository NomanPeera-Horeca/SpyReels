import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

describe("Instagram popular search: a phrase with no Reels", () => {
  it("is an empty result, not an error (provider answers 404)", async () => {
    process.env.SCRAPECREATORS_API_KEY ||= "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, message: "No results" }), { status: 404 })));
    const { searchInstagramPopular } = await import("./instagram");
    await expect(searchInstagramPopular("Sales mix management")).resolves.toEqual({ posts: [], rawCount: 0, noResults: true });
  });
  it("still fails loudly on a real outage", async () => {
    process.env.SCRAPECREATORS_API_KEY ||= "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const { searchInstagramPopular } = await import("./instagram");
    await expect(searchInstagramPopular("restaurant tips")).rejects.toThrow("HTTP 500");
  });
});
