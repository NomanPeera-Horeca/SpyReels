import { describe, expect, it } from "vitest";
import {
  ENTRY_PLATFORM_TTL_MS,
  defaultResearchPlatform,
  readEntryPlatform,
  rememberEntryPlatform,
} from "./entryPlatform";

function memoryStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("entry platform (RESEARCH_PLATFORM_CARRY)", () => {
  it("remembers ?platform= from the first link and reads it back", () => {
    const store = memoryStore();
    rememberEntryPlatform("?platform=youtube", store, 1000);
    expect(readEntryPlatform(store, 2000)).toBe("youtube");
  });

  it("ignores links without a known platform", () => {
    const store = memoryStore();
    rememberEntryPlatform("?platform=myspace", store, 1000);
    rememberEntryPlatform("", store, 1000);
    expect(readEntryPlatform(store, 2000)).toBeNull();
  });

  it("forgets it after a day", () => {
    const store = memoryStore();
    rememberEntryPlatform("?platform=tiktok", store, 0 + 1);
    expect(readEntryPlatform(store, ENTRY_PLATFORM_TTL_MS + 2)).toBeNull();
  });

  it("YouTube visitor who went through onboarding lands on YouTube research (Dec 18 case)", () => {
    expect(
      defaultResearchPlatform({ urlPlatform: null, handoffPlatform: null, entryPlatform: "youtube", carryOn: true })
    ).toBe("youtube");
  });

  it("switch off keeps Instagram; explicit link and handed-over creator still win", () => {
    expect(
      defaultResearchPlatform({ urlPlatform: null, handoffPlatform: null, entryPlatform: "youtube", carryOn: false })
    ).toBe("instagram");
    expect(
      defaultResearchPlatform({ urlPlatform: "tiktok", handoffPlatform: null, entryPlatform: "youtube", carryOn: true })
    ).toBe("tiktok");
    expect(
      defaultResearchPlatform({ urlPlatform: null, handoffPlatform: "instagram", entryPlatform: "youtube", carryOn: true })
    ).toBe("instagram");
  });
});
