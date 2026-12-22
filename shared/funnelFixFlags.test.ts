import { describe, expect, it } from "vitest";
import {
  funnelClientFlags,
  parseOnFlag,
  quietAccountEarlyStopOn,
  scriptWithoutProfileOn,
  shouldStopQuietAccount,
} from "./funnelFixFlags";

describe("funnel fix switches", () => {
  it("are all off by default and only an explicit yes turns them on", () => {
    expect(parseOnFlag(undefined)).toBe(false);
    expect(parseOnFlag("false")).toBe(false);
    expect(parseOnFlag(" on ")).toBe(true);
    expect(quietAccountEarlyStopOn({})).toBe(false);
    expect(scriptWithoutProfileOn({})).toBe(false);
    expect(funnelClientFlags({})).toEqual({ previewPlayIosFix: false, researchPlatformCarry: false });
    expect(funnelClientFlags({ PREVIEW_PLAY_IOS_FIX: "1", RESEARCH_PLATFORM_CARRY: "true" })).toEqual({
      previewPlayIosFix: true,
      researchPlatformCarry: true,
    });
  });
});

describe("shouldStopQuietAccount", () => {
  const base = { enabled: true, inWindowCount: 0, consecutiveInWindowEmptyPages: 2, collectedCount: 10, minDisplay: 10 };
  it("stops a quiet account once enough older posts are held", () => {
    expect(shouldStopQuietAccount(base)).toBe(true);
  });
  it("never stops when the switch is off", () => {
    expect(shouldStopQuietAccount({ ...base, enabled: false })).toBe(false);
  });
  it("keeps going for an account with recent posts (the existing rule handles it)", () => {
    expect(shouldStopQuietAccount({ ...base, inWindowCount: 1 })).toBe(false);
  });
  it("keeps going until it holds enough to show", () => {
    expect(shouldStopQuietAccount({ ...base, collectedCount: 9 })).toBe(false);
    expect(shouldStopQuietAccount({ ...base, consecutiveInWindowEmptyPages: 1 })).toBe(false);
  });
});
