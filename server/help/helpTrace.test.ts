import { describe, expect, it, vi } from "vitest";
import { helpGenerationProperties, recordHelpGeneration } from "./helpTrace";

const base = {
  traceId: "t-1",
  distinctId: "user_7",
  signedIn: true,
  planName: "Pro",
  page: "/research",
  history: [
    { role: "user" as const, content: "How many researches do I have left?" },
  ],
  answerText: "You have 12 left this month.",
  actions: [{ key: "my_plan" as const, label: "Open My plan", href: "/plan" }],
  suggestPerson: false,
  usage: { model: "claude-haiku", provider: "anthropic", inputTokens: 900, outputTokens: 40, costUsd: 0.001, latencyMs: 1500 },
};

describe("help chat AI record", () => {
  it("has the question, the answer, cost and speed", () => {
    const p = helpGenerationProperties(base);
    expect(p.$ai_trace_id).toBe("t-1");
    expect(p.help_question).toBe("How many researches do I have left?");
    expect(p.$ai_output_choices).toEqual([{ role: "assistant", content: "You have 12 left this month." }]);
    expect(p.help_actions).toEqual(["my_plan"]);
    expect(p.$ai_latency).toBe(1.5);
    expect(p.$ai_is_error).toBe(false);
  });
  it("marks failures and limit hits", () => {
    expect(helpGenerationProperties({ ...base, usage: null, error: "timeout" }).$ai_is_error).toBe(true);
    expect(helpGenerationProperties({ ...base, limited: true }).help_limited).toBe(true);
  });
  it("sends a $ai_generation event and never throws", async () => {
    const capture = vi.fn().mockRejectedValue(new Error("down"));
    expect(() => recordHelpGeneration(base, capture)).not.toThrow();
    expect(capture).toHaveBeenCalledWith(expect.objectContaining({ event: "$ai_generation", distinctId: "user_7" }));
  });
});
