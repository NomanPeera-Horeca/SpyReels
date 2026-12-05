import { beforeEach, describe, expect, it } from "vitest";
import { askHelp, buildHelpSystemPrompt, nextResetLabel, parseHelpAnswer, resetHelpLimitsForTests, takeHelpQuestion, trimHistory } from "./helpChat";
import { planFactsText } from "./helpGuide";
import { PLANS } from "../stripe/products";
import { helpChatEnabledFor } from "../routers/helpRouter";

beforeEach(() => resetHelpLimitsForTests());

const facts = { name: "Alex", planName: "Free", researchesUsed: 2, researchesLimit: 2, remakesUsed: 1, remakesLimit: 3, resetsOn: "Jan 1", recentCreators: ["gregogallagher"] };

describe("answers", () => {
  it("only keeps allowed buttons, at most 2, and none that need an account for visitors", () => {
    const raw = 'Sure! {"text":"Open it here.","actions":["creator_research","https://evil.example","pricing","ask_agent"],"suggestPerson":false}';
    expect(parseHelpAnswer(raw, true).actions.map(a => a.key)).toEqual(["creator_research", "pricing"]);
    expect(parseHelpAnswer(raw, false).actions.map(a => a.key)).toEqual(["pricing"]);
    expect(parseHelpAnswer(raw, true).actions[0].href).toBe("/research");
  });
  it("falls back to plain text when the model doesn't return JSON", () => {
    expect(parseHelpAnswer("Hello there", true)).toEqual({ text: "Hello there", actions: [], suggestPerson: false });
  });
  it("uses real plan numbers and the person's own usage; visitors see no account", () => {
    expect(planFactsText()).toContain(`${PLANS.free.limits.scrapesPerMonth} creator researches per month`);
    const signedIn = buildHelpSystemPrompt({ facts, page: "/research" });
    expect(signedIn).toContain("Creator researches this month: 2 of 2");
    expect(signedIn).toContain("@gregogallagher");
    const visitor = buildHelpSystemPrompt({ facts: null, page: "/pricing" });
    expect(visitor).toContain("NOT signed in");
    const visitorActions = visitor.split("actions: 0 to 2 keys from:")[1];
    expect(visitorActions).not.toContain("ask_agent");
    expect(visitor).not.toContain("point to ask_agent");
  });
  it("keeps recent turns, starting with the person", () => {
    const msgs = [{ role: "assistant" as const, content: "Hi" }, { role: "user" as const, content: "  q1 " }, { role: "assistant" as const, content: "" }];
    expect(trimHistory(msgs)).toEqual([{ role: "user", content: "q1" }]);
  });
  it("asks the model with the history and returns a safe answer", async () => {
    const out = await askHelp({ messages: [{ role: "user", content: "How many researches left?" }], facts, page: null, call: async (sys, m) => { expect(sys).toContain("2 of 2"); expect(m).toHaveLength(1); return '{"text":"You have used 2 of 2.","actions":["pricing"]}'; } });
    expect(out.text).toBe("You have used 2 of 2.");
    expect(out.actions[0].label).toBe("See plans");
  });
  it("resets on the 1st of next month", () => {
    expect(nextResetLabel(new Date("2026-12-02T10:00:00Z"))).toBe("Jan 1");
  });
});

describe("daily limits", () => {
  it("stops at the limit and resets the next day", () => {
    const d1 = new Date("2026-12-02T10:00:00Z");
    expect(takeHelpQuestion("u:1", 2, d1)).toBe(true);
    expect(takeHelpQuestion("u:1", 2, d1)).toBe(true);
    expect(takeHelpQuestion("u:1", 2, d1)).toBe(false);
    expect(takeHelpQuestion("u:1", 2, new Date("2026-12-03T00:01:00Z"))).toBe(true);
  });
});

describe("switch HELP_CHAT_MODE", () => {
  const customer = { role: "user", email: "c@x.com", createdAt: new Date() } as never;
  const admin = { role: "admin", email: "a@x.com", createdAt: new Date() } as never;
  it("is off by default", () => {
    expect(helpChatEnabledFor(customer, {})).toBe(false);
    expect(helpChatEnabledFor(null, {})).toBe(false);
  });
  it("internal: team only, never visitors", () => {
    expect(helpChatEnabledFor(admin, { HELP_CHAT_MODE: "internal" })).toBe(true);
    expect(helpChatEnabledFor(customer, { HELP_CHAT_MODE: "internal" })).toBe(false);
    expect(helpChatEnabledFor(null, { HELP_CHAT_MODE: "internal" })).toBe(false);
  });
  it("all: everyone, including visitors", () => {
    expect(helpChatEnabledFor(null, { HELP_CHAT_MODE: "all" })).toBe(true);
  });
});

describe("guide facts", () => {
  it("tells the assistant there is no keyword or text search", () => {
    const prompt = buildHelpSystemPrompt({ facts: null, page: null });
    expect(prompt).toContain("no keyword or text search anywhere");
    expect(prompt).toContain("one creator at a time");
  });
});
