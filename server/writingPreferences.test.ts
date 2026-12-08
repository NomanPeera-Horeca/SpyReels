import { afterEach, describe, expect, it, vi } from "vitest";

const execute = vi.fn();
vi.mock("./db", () => ({ getDb: async () => ({ execute }) }));

import { getVoiceExamples, getWritingPreferences, loadWritingVoiceLine } from "./writingPreferences";
import { remakeVoiceBlock } from "./recreate/generateRemakeContent";

const llmReply = (content: string) =>
  vi.fn(async () => ({ choices: [{ message: { content } }] }) as never);

afterEach(() => {
  execute.mockReset();
  delete process.env.WRITES_DIALOG_V2;
});

describe("writingPreferences", () => {
  it("reads saved choices and ignores unknown values", async () => {
    execute.mockResolvedValueOnce([[{ voice: "bold", style: "weird", pillarsJson: '["Meals","meals"]' }]]);
    expect(await getWritingPreferences(7)).toEqual({ voice: "bold", style: null, pillars: ["Meals"] });
  });

  it("treats a missing table as nothing saved", async () => {
    execute.mockRejectedValueOnce(new Error("Table 'writing_preferences' doesn't exist"));
    expect(await getWritingPreferences(7)).toBeNull();
  });

  it("adds nothing to prompts while the switch is off", async () => {
    expect(await loadWritingVoiceLine(7)).toBeNull();
    expect(execute).not.toHaveBeenCalled();
    process.env.WRITES_DIALOG_V2 = "on";
    execute.mockResolvedValueOnce([[{ voice: "direct", style: null, pillarsJson: null }]]);
    expect(await loadWritingVoiceLine(7)).toBe("The creator chose: Write in a direct and practical voice.");
  });

  it("uses cached examples without calling the AI", async () => {
    const cached = { direct: "A", conversational: "B", bold: "C" };
    execute.mockResolvedValueOnce([[{ examplesKey: "k1", examplesJson: JSON.stringify(cached) }]]);
    const llm = llmReply("{}");
    expect(await getVoiceExamples(7, { key: "k1", niche: "Fitness", audience: null, pillars: [] }, { llm })).toEqual(cached);
    expect(llm).not.toHaveBeenCalled();
  });

  it("writes new examples once and stores them", async () => {
    execute.mockResolvedValueOnce([[]]).mockResolvedValueOnce([{}]);
    const llm = llmReply('{"direct":"Do this first.","conversational":"Here is what I learned.","bold":"Your diet is wrong."}');
    const out = await getVoiceExamples(7, { key: "k2", niche: "Fitness", audience: "Moms", pillars: ["Meals"] }, { llm });
    expect(out?.bold).toBe("Your diet is wrong.");
    expect(llm).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("returns null (dialog shows voices without examples) when the AI fails", async () => {
    execute.mockResolvedValueOnce([[]]);
    const llm = vi.fn(async () => {
      throw new Error("timeout");
    });
    expect(await getVoiceExamples(7, { key: "k3", niche: "Fitness", audience: null, pillars: [] }, { llm: llm as never })).toBeNull();
  });
});

describe("remakeVoiceBlock", () => {
  it("adds the voice and keeps the viral structure in charge", () => {
    expect(remakeVoiceBlock(null)).toBe("");
    const block = remakeVoiceBlock("The creator chose: Write in a bold and punchy voice.");
    expect(block).toContain("CREATOR VOICE");
    expect(block).toContain("Keep the viral structure");
  });
});
