import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deadHandlesFromRows,
  hideDeadCreatorsOn,
  isAccountGoneFailure,
  loadDeadCreatorKeys,
  resetDeadCreatorCacheForTests,
} from "./deadCreators";

describe("dead creators", () => {
  beforeEach(() => resetDeadCreatorCacheForTests());

  it("is off unless HOME_HIDE_DEAD_CREATORS=on", () => {
    expect(hideDeadCreatorsOn({})).toBe(false);
    expect(hideDeadCreatorsOn({ HOME_HIDE_DEAD_CREATORS: "on" })).toBe(true);
  });

  it("knows a gone account from a private one or a provider hiccup", () => {
    expect(isAccountGoneFailure(`Failed to fetch TikTok profile for "@rrwwe37": Account doesn't exist`)).toBe(true);
    expect(isAccountGoneFailure(`Channel "@x" not found. Please check the handle and try again.`)).toBe(true);
    expect(isAccountGoneFailure(null, "handle_not_found")).toBe(true);
    expect(isAccountGoneFailure("The account @x is private. Only public accounts can be scraped.")).toBe(false);
    expect(isAccountGoneFailure("Instagram rate limited (429), usually temporary")).toBe(false);
    expect(isAccountGoneFailure("research timed out")).toBe(false);
  });

  it("uses only the latest finished research per handle", () => {
    const dead = deadHandlesFromRows([
      { h: "back", status: "completed", errorMessage: null },
      { h: "back", status: "failed", errorMessage: "Account doesn't exist" },
      { h: "gone", status: "failed", errorMessage: "Account doesn't exist" },
      { h: "gone", status: "completed", errorMessage: null },
      { h: "flaky", status: "failed", errorMessage: "timeout" },
    ]);
    expect(Array.from(dead)).toEqual(["gone"]);
  });

  it("returns platform:handle keys, caches answers, and hides nothing on errors", async () => {
    const exec = vi.fn(async () => [{ h: "rrwwe37", status: "failed", errorMessage: "Account doesn't exist" }]);
    const creators = [
      { platform: "tiktok", handle: "@RRWWE37" },
      { platform: "tiktok", handle: "alive" },
    ];
    const keys = await loadDeadCreatorKeys(creators, { exec, now: 1000 });
    expect(Array.from(keys)).toEqual(["tiktok:rrwwe37"]);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(Array.from(await loadDeadCreatorKeys(creators, { exec, now: 2000 }))).toEqual(["tiktok:rrwwe37"]);
    expect(exec).toHaveBeenCalledTimes(1);

    resetDeadCreatorCacheForTests();
    const broken = vi.fn(async () => {
      throw new Error("db down");
    });
    expect((await loadDeadCreatorKeys(creators, { exec: broken })).size).toBe(0);
  });
});
