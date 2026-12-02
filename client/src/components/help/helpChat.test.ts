import { describe, expect, it } from "vitest";
import { applyPhoneTyping, phoneProblem } from "./PhoneInput";
import { flagOf, guessPhoneCountry, searchPhoneCountries } from "./phoneCountries";
import { helpHiddenOn, historyForServer, isEarlierVisit } from "./helpChatStore";

describe("phone countries", () => {
  it("guesses country from time zone, then language", () => {
    expect(guessPhoneCountry("Asia/Kolkata", ["en-US"])).toBe("IN");
    expect(guessPhoneCountry("UTC", ["en-GB"])).toBe("GB");
  });
  it("searches by name and dial code", () => {
    expect(searchPhoneCountries("india").some(c => c.code === "IN")).toBe(true);
    expect(searchPhoneCountries("+44").some(c => c.code === "GB")).toBe(true);
  });
  it("makes flags", () => {
    expect(flagOf("US")).toBe("🇺🇸");
  });
});

describe("phone input", () => {
  it("switches country when a + number is pasted", () => {
    const r = applyPhoneTyping({ country: "US", text: "" }, "+44 7400 123456");
    expect(r.value.country).toBe("GB");
    expect(r.switched).toBe(true);
  });
  it("keeps the picked country when the dial code already matches", () => {
    const r = applyPhoneTyping({ country: "GB", text: "" }, "+44 7911 123456");
    expect(r.value.country).toBe("GB");
    expect(r.switched).toBe(false);
  });
  it("explains a short number in plain words", () => {
    expect(phoneProblem({ country: "IN", text: "98765" })).toMatch(/too short/);
    expect(phoneProblem({ country: "US", text: "(201) 555-0123" })).toBeNull();
  });
});

describe("chat store", () => {
  it("hides on onboarding, studio, admin", () => {
    expect(helpHiddenOn("/studio")).toBe(true);
    expect(helpHiddenOn("/onboarding/step")).toBe(true);
    expect(helpHiddenOn("/research")).toBe(false);
  });
  it("sends only real, sent turns", () => {
    const h = historyForServer([
      { id: "1", role: "user", content: "hi" },
      { id: "2", role: "assistant", content: "✓ Opened", note: true },
      { id: "3", role: "user", content: "later", status: "waiting" },
    ]);
    expect(h).toEqual([{ role: "user", content: "hi" }]);
  });
  it("marks an earlier visit after 10 minutes", () => {
    expect(isEarlierVisit(0, 11 * 60_000)).toBe(true);
    expect(isEarlierVisit(null, 1)).toBe(false);
  });
});
