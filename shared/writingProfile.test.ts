import { describe, expect, it } from "vitest";
import {
  SAMPLE_AUDIENCE,
  cleanAudience,
  composeWritingDescription,
  readWritingChoices,
  sampleProfileCleanupPatch,
  stripSamplePillars,
  voiceExamplesFor,
} from "./writingProfile";

describe("stripSamplePillars", () => {
  it("removes the sample pillars sentence", () => {
    expect(
      stripSamplePillars(
        "Direct and practical. Reel style: Direct Educator. Content pillars: Profit levers, Menu design, Ops systems, Buildouts."
      )
    ).toBe("Direct and practical. Reel style: Direct Educator.");
  });
  it("keeps pillars the person added after the samples", () => {
    expect(
      stripSamplePillars("Coach. Content pillars: Profit levers, Menu design, Ops systems, Buildouts, Fitness tips.")
    ).toBe("Coach. Content pillars: Fitness tips.");
  });
  it("leaves other text alone", () => {
    expect(stripSamplePillars("I sell kitchen gear. Content pillars: Knives, Pans.")).toBe(
      "I sell kitchen gear. Content pillars: Knives, Pans."
    );
    expect(stripSamplePillars(null)).toBeNull();
  });
});

describe("sampleProfileCleanupPatch", () => {
  it("cleans both sample fields", () => {
    expect(
      sampleProfileCleanupPatch({
        businessDescription: "Content pillars: Profit levers, Menu design, Ops systems, Buildouts.",
        targetAudience: SAMPLE_AUDIENCE,
      })
    ).toEqual({ businessDescription: null, targetAudience: null });
  });
  it("returns null for a clean row (so it is safe to run again)", () => {
    expect(sampleProfileCleanupPatch({ businessDescription: "I teach yoga.", targetAudience: "Busy moms" })).toBeNull();
    expect(sampleProfileCleanupPatch({ businessDescription: null, targetAudience: null })).toBeNull();
  });
});

describe("cleanAudience", () => {
  it("treats placeholders as not set", () => {
    expect(cleanAudience(SAMPLE_AUDIENCE)).toBeNull();
    expect(cleanAudience("General audience")).toBeNull();
    expect(cleanAudience("  ")).toBeNull();
    expect(cleanAudience("Women 30-45")).toBe("Women 30-45");
  });
});

describe("voiceExamplesFor", () => {
  it("writes for the person's topic, never restaurants", () => {
    const ex = voiceExamplesFor("Easy meals");
    expect(ex.direct).toContain("easy meals");
    expect(Object.values(ex).join(" ")).not.toMatch(/kitchen|menu|restaurant/i);
    expect(voiceExamplesFor("AI tools").bold).toContain("AI tools");
    expect(voiceExamplesFor(null).direct).toContain("your topic");
  });
});

describe("composeWritingDescription / readWritingChoices", () => {
  it("keeps the person's text and appends one line, replaced on the next save", () => {
    const first = composeWritingDescription({ existing: "I help busy moms.", voice: "bold", style: "story" });
    expect(first).toBe("I help busy moms.\nVoice: Bold and punchy. Reel style: Storyteller.");
    const second = composeWritingDescription({ existing: first, voice: "direct", style: "educator", pillars: ["Meals", "Sleep"] });
    expect(second).toBe(
      "I help busy moms.\nVoice: Direct and practical. Reel style: Direct Educator. Content pillars: Meals, Sleep."
    );
    expect(readWritingChoices(second)).toEqual({
      voice: "direct",
      style: "educator",
      pillars: ["Meals", "Sleep"],
      ownText: "I help busy moms.",
    });
  });
  it("never saves sample pillars and stays within 1000 characters", () => {
    const out = composeWritingDescription({
      existing: "x".repeat(1200) + " Content pillars: Profit levers, Menu design, Ops systems, Buildouts.",
      voice: "direct",
      style: "educator",
    });
    expect(out).not.toContain("Profit levers");
    expect(out.length).toBeLessThanOrEqual(1000);
  });
});

import {
  MAX_PILLARS,
  normalizePillars,
  parseVoiceExamples,
  planPillarChanges,
  voiceExamplesKey,
  withWritingVoice,
  writingVoiceLine,
} from "./writingProfile";

describe("v3: pillars", () => {
  it("trims, drops repeats (any case) and keeps at most six", () => {
    expect(normalizePillars([" Meals ", "meals", "", "Sleep", "a", "b", "c", "d", "e"])).toEqual([
      "Meals",
      "Sleep",
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(MAX_PILLARS).toBe(6);
  });
  it("plans removals and additions, keeping unchanged items", () => {
    const current = [
      { id: "p1", title: "Meals" },
      { id: "p2", title: "Sleep" },
    ];
    expect(planPillarChanges(current, ["meals", "Workouts"])).toEqual({ removeIds: ["p2"], addTitles: ["Workouts"] });
    expect(planPillarChanges(current, ["Meals", "Sleep"])).toEqual({ removeIds: [], addTitles: [] });
  });
});

describe("v3: the line every writer gets", () => {
  it("states voice and Reel style; remakes get the voice only", () => {
    const prefs = { voice: "bold", style: "story", pillars: ["Meals"] };
    expect(writingVoiceLine(prefs)).toBe(
      "The creator chose: Write in a bold and punchy voice. Reel style: Storyteller (Personal experience, tension, lesson)."
    );
    expect(writingVoiceLine(prefs, { includeStyle: false })).toBe("The creator chose: Write in a bold and punchy voice.");
    expect(writingVoiceLine(prefs, { includePillars: true })).toContain("Content pillars: Meals.");
  });
  it("is null when nothing usable is saved", () => {
    expect(writingVoiceLine(null)).toBeNull();
    expect(writingVoiceLine({ voice: "shouty", style: null })).toBeNull();
  });
  it("adds the line once to the brand description", () => {
    const line = "The creator chose: Write in a bold and punchy voice.";
    const once = withWritingVoice("I coach moms.", line);
    expect(once).toBe(`I coach moms.\n${line}`);
    expect(withWritingVoice(once, line)).toBe(once);
    expect(withWritingVoice(null, line)).toBe(line);
    expect(withWritingVoice("I coach moms.", null)).toBe("I coach moms.");
  });
});

describe("v3: AI voice examples", () => {
  it("cache key changes only when the profile changes", () => {
    const a = voiceExamplesKey({ niche: "Fitness", audience: "Moms", pillars: ["Meals"] });
    expect(voiceExamplesKey({ niche: "fitness", audience: "moms", pillars: [" Meals"] })).toBe(a);
    expect(voiceExamplesKey({ niche: "Fitness", audience: "Dads", pillars: ["Meals"] })).not.toBe(a);
  });
  it("accepts only three usable lines", () => {
    expect(parseVoiceExamples({ direct: "A", conversational: "B", bold: "“C”" })).toEqual({
      direct: "A",
      conversational: "B",
      bold: "C",
    });
    expect(parseVoiceExamples({ direct: "A", conversational: "B" })).toBeNull();
    expect(parseVoiceExamples({ direct: "A", conversational: "B", bold: "x".repeat(200) })).toBeNull();
    expect(parseVoiceExamples("nope")).toBeNull();
  });
});
