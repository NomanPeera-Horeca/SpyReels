import { beforeEach, describe, expect, it } from "vitest";
import {
  isUnlikelyInstagramPhrase,
  noteEmptyInstagramPhrase,
  resetEmptyInstagramPhrasesForTests,
  tuneInstagramPopularQueries,
} from "../instagramPopularDiscovery";

beforeEach(() => resetEmptyInstagramPhrasesForTests());

describe("Instagram search phrases (from production logs Nov 26 - Dec 2)", () => {
  it("spots wording Instagram had no Reels for", () => {
    for (const q of ["Item placement psychology", "Margin improvement tactics", "Profit margin optimization", "Sales mix analysis", "restaurant operations manager jobs", "restaurant operations book", "how to become a restaurant operations", "how to restaurant operations"]) {
      expect(isUnlikelyInstagramPhrase(q)).toBe(true);
    }
  });
  it("keeps plain creator wording that works", () => {
    for (const q of ["restaurant management tips", "food cost", "staff training", "restaurant marketing", "menu pricing", "restaurant operations"]) {
      expect(isUnlikelyInstagramPhrase(q)).toBe(false);
    }
  });
  it("swaps bad phrases for plain fallbacks, same number of searches", () => {
    const out = tuneInstagramPopularQueries(
      ["Item placement psychology", "Menu design", "Margin improvement tactics"],
      ["menu engineering", "menu pricing", "food cost"],
      3
    );
    expect(out).toEqual(["menu design", "menu engineering", "menu pricing"]);
  });
  it("skips a phrase that found nothing for 7 days, then tries it again", () => {
    const t0 = Date.UTC(2026, 11, 2);
    noteEmptyInstagramPhrase("Restaurant margins", t0);
    expect(tuneInstagramPopularQueries(["Restaurant margins"], ["restaurant profit"], 1, t0 + 60_000)).toEqual(["restaurant profit"]);
    expect(tuneInstagramPopularQueries(["Restaurant margins"], ["restaurant profit"], 1, t0 + 8 * 24 * 3600_000)).toEqual(["restaurant margins"]);
  });
  it("never searches more than asked, and dedupes", () => {
    expect(tuneInstagramPopularQueries(["food cost", "Food Cost", "menu pricing"], ["food cost", "restaurant profit"], 2)).toEqual(["food cost", "menu pricing"]);
  });
});
