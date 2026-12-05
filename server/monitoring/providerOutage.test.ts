import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isProviderDownStatus,
  noteOutageAffectedLookup,
  noteProviderOutageStatus,
  planOutageEmail,
  providerOutageMessageFor,
  resetProviderOutageForTests,
  visibleLookupReason,
} from "./providerOutage";
import { classifyLookupError } from "../personalization/onboarding/profileLookupDeps";
import { InstagramProviderError } from "../instagram";

const MIN = 60_000;
const user = { id: 7, role: "user" as const, email: "someone@example.com", createdAt: new Date("2026-12-01T00:00:00Z") };

beforeEach(() => resetProviderOutageForTests());

describe("switch PROVIDER_OUTAGE_MODE", () => {
  it("is off by default: users keep today's generic message", () => {
    expect(providerOutageMessageFor(user, {})).toBe(false);
    expect(visibleLookupReason("provider_down", user, {})).toBe("error");
  });
  it("all: everyone sees the clear message", () => {
    expect(visibleLookupReason("provider_down", user, { PROVIDER_OUTAGE_MODE: "all" })).toBe("provider_down");
  });
  it("internal: only internal users", () => {
    expect(providerOutageMessageFor(user, { PROVIDER_OUTAGE_MODE: "internal" })).toBe(false);
    expect(providerOutageMessageFor({ ...user, role: "admin" }, { PROVIDER_OUTAGE_MODE: "internal" })).toBe(true);
  });
  it("leaves other reasons alone", () => {
    expect(visibleLookupReason("not_found", user, {})).toBe("not_found");
  });
});

describe("which failures count as the provider being down", () => {
  it("402 and 5xx do; 403, 404, 429 and 504 do not", () => {
    expect([402, 500, 502, 503].every(isProviderDownStatus)).toBe(true);
    expect([403, 404, 429, 504, 200].some(isProviderDownStatus)).toBe(false);
  });
  it("classifies Instagram and TikTok/YouTube errors", () => {
    expect(classifyLookupError(new InstagramProviderError("x", { httpStatus: 402, detail: "http_402" }))).toBe("provider_down");
    expect(classifyLookupError(new InstagramProviderError("x", { httpStatus: 403, detail: "http_403" }))).toBe("unavailable");
    expect(classifyLookupError(new Error('Failed to fetch TikTok profile for "@a": HTTP 402'))).toBe("provider_down");
    expect(classifyLookupError(new Error('Failed to fetch TikTok profile for "@a": HTTP 404'))).toBe("error");
  });
});

describe("owner emails", () => {
  it("starts quietly, reminds at most hourly with counts, then says back to normal", () => {
    const t0 = Date.parse("2026-12-04T02:03:00Z");
    expect(planOutageEmail(402, t0)).toBeNull();
    noteOutageAffectedLookup(1);
    noteOutageAffectedLookup(1);
    noteOutageAffectedLookup(2);
    expect(planOutageEmail(402, t0 + 30 * MIN)).toBeNull();
    const reminder = planOutageEmail(402, t0 + 61 * MIN);
    expect(reminder?.subject).toMatch(/still down/);
    expect(reminder?.lines.join(" ")).toContain("3 lookups, 2 people");
    expect(reminder?.lines.join(" ")).toContain("02:03 UTC");
    expect(planOutageEmail(402, t0 + 90 * MIN)).toBeNull();
    const back = planOutageEmail(200, t0 + 14 * 60 * MIN);
    expect(back?.subject).toMatch(/back to normal/);
    expect(back?.lines[0]).toContain("14 hours");
    expect(planOutageEmail(200, t0 + 15 * 60 * MIN)).toBeNull();
  });
  it("a short blip sends nothing", () => {
    const t0 = 1_000_000;
    expect(planOutageEmail(503, t0)).toBeNull();
    expect(planOutageEmail(200, t0 + 2 * MIN)).toBeNull();
  });
  it("only sends when the switch is on and an alert address is set", async () => {
    const send = vi.fn(async () => {});
    const t0 = 5_000_000;
    noteProviderOutageStatus(402, t0, { env: {}, send });
    noteProviderOutageStatus(402, t0 + 61 * MIN, { env: { ALERT_EMAIL: "owner@example.com" }, send });
    noteProviderOutageStatus(402, t0 + 122 * MIN, { env: { PROVIDER_OUTAGE_MODE: "all", ALERT_EMAIL: "owner@example.com" }, send });
    await new Promise(r => setTimeout(r, 0));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBe("owner@example.com");
  });
});
