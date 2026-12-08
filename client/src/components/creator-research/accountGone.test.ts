import { describe, expect, it } from "vitest";
import { accountGoneFromSearch } from "./CreatorResearchV2";

describe("account gone card from the URL", () => {
  it("reads TikTok and YouTube handles", () => {
    expect(accountGoneFromSearch("?platform=tiktok&gone=rrwwe37")).toEqual({ handle: "rrwwe37", platform: "tiktok" });
    expect(accountGoneFromSearch("platform=youtube&gone=%40chan")).toEqual({ handle: "chan", platform: "youtube" });
  });
  it("shows nothing without a handle or for other platforms", () => {
    expect(accountGoneFromSearch("?platform=tiktok")).toBeNull();
    expect(accountGoneFromSearch("?gone=x")).toBeNull();
    expect(accountGoneFromSearch("?platform=instagram&gone=x")).toBeNull();
  });
});
