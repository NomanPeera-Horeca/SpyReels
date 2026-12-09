import { describe, expect, it } from "vitest";
import {
  ENTERED_GRACE_MS,
  enteredBeforeThisVisit,
  entryWaitView,
  parseFirstVisitFlag,
} from "./firstVisitEntry";

describe("parseFirstVisitFlag", () => {
  it("is off unless explicitly on", () => {
    expect(parseFirstVisitFlag(undefined)).toBe(false);
    expect(parseFirstVisitFlag("")).toBe(false);
    expect(parseFirstVisitFlag("0")).toBe(false);
    expect(parseFirstVisitFlag("false")).toBe(false);
    expect(parseFirstVisitFlag("maybe")).toBe(false);
    expect(parseFirstVisitFlag("1")).toBe(true);
    expect(parseFirstVisitFlag(" TRUE ")).toBe(true);
    expect(parseFirstVisitFlag("on")).toBe(true);
  });
});

describe("enteredBeforeThisVisit", () => {
  const loadedAt = Date.UTC(2026, 11, 9, 12, 0, 0);
  it("no stamp is a new customer", () => {
    expect(enteredBeforeThisVisit(null, loadedAt)).toBe(false);
    expect(enteredBeforeThisVisit("not a date", loadedAt)).toBe(false);
  });
  it("a stamp from this visit (opening onboarding now) is still a new customer", () => {
    expect(enteredBeforeThisVisit(new Date(loadedAt + 800), loadedAt)).toBe(false);
    expect(enteredBeforeThisVisit(new Date(loadedAt - ENTERED_GRACE_MS + 1), loadedAt)).toBe(false);
  });
  it("a stamp from an earlier visit means they left something", () => {
    expect(enteredBeforeThisVisit(new Date(loadedAt - 60_000), loadedAt)).toBe(true);
    expect(enteredBeforeThisVisit(new Date(loadedAt - 60_000).toISOString(), loadedAt)).toBe(true);
  });
});

describe("entryWaitView", () => {
  it("switch off keeps today's screen for everyone", () => {
    expect(entryWaitView({ flag: false, savedProgressSeen: false })).toBe("today");
    expect(entryWaitView({ flag: false, savedProgressSeen: true })).toBe("today");
  });
  it("new customer never sees Restoring", () => {
    expect(entryWaitView({ flag: true, savedProgressSeen: false })).toBe("outline");
    expect(entryWaitView({ flag: null, savedProgressSeen: false })).toBe("outline");
  });
  it("returning customer with saved answers keeps Restoring", () => {
    expect(entryWaitView({ flag: true, savedProgressSeen: true })).toBe("restoring");
  });
});
