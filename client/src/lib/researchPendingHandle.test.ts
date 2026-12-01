import { afterEach, describe, expect, it } from "vitest";
import {
  applyLandingAuthHandoff,
  consumeResearchPendingHandle,
  hasResearchPendingHandle,
  parseLandingAuthQuery,
  stashResearchHandleForAfterAuth,
} from "./researchPendingHandle";

const memory = new Map<string, string>();
const sessionStorageStub = {
  getItem(key: string) {
    return memory.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    memory.set(key, value);
  },
  removeItem(key: string) {
    memory.delete(key);
  },
  clear() {
    memory.clear();
  },
};

Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: sessionStorageStub,
});

afterEach(() => {
  memory.clear();
});

describe("landing auth query handoff", () => {
  it("reads the Viral Reel Finder signup URL the Next page actually emits", () => {
    const parsed = parseLandingAuthQuery(
      "?auth=signup&returnTo=%2Fresearch&researchHandle=noman_peera"
    );

    expect(parsed).toEqual({
      auth: "signup",
      returnTo: "/research",
      researchHandle: "noman_peera",
    });
  });

  it("rejects unsafe returnTo values", () => {
    expect(parseLandingAuthQuery("?auth=signup&returnTo=https://evil.test").returnTo).toBeUndefined();
    expect(parseLandingAuthQuery("?auth=signup&returnTo=//evil.test").returnTo).toBeUndefined();
  });

  it("stashes the handle so /research can consume it after auth", () => {
    const parsed = applyLandingAuthHandoff(
      "?auth=signup&returnTo=/research&researchHandle=noman_peera"
    );
    expect(parsed.auth).toBe("signup");
    expect(parsed.returnTo).toBe("/research");

    const pending = consumeResearchPendingHandle();
    expect(pending).toEqual({
      handle: "noman_peera",
      autostart: true,
      platform: "instagram",
    });
    expect(consumeResearchPendingHandle().handle).toBeNull();
  });
});

describe("hasResearchPendingHandle", () => {
  it("is false when nothing is stashed", () => {
    expect(hasResearchPendingHandle()).toBe(false);
  });

  it("is true after a stash and does NOT consume it", () => {
    stashResearchHandleForAfterAuth("nike", true, "instagram");
    expect(hasResearchPendingHandle()).toBe(true);
    expect(hasResearchPendingHandle()).toBe(true);
    expect(consumeResearchPendingHandle().handle).toBe("nike");
    expect(hasResearchPendingHandle()).toBe(false);
  });
});

describe("remembered creator survives sign-up in another tab", () => {
  const local = new Map<string, string>();
  const localStub = {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: localStub });
  afterEach(() => local.clear());

  it("a new tab (empty session storage) still finds it", async () => {
    const { peekResearchPendingHandle } = await import("./researchPendingHandle");
    stashResearchHandleForAfterAuth("chef_ana", true, "tiktok");
    memory.clear(); // new tab: this tab's storage is gone
    expect(peekResearchPendingHandle()).toEqual({ handle: "chef_ana", autostart: true, platform: "tiktok" });
  });

  it("peeking does not forget it; clearing does", async () => {
    const { peekResearchPendingHandle, clearResearchPendingHandle } = await import("./researchPendingHandle");
    stashResearchHandleForAfterAuth("nike");
    expect(peekResearchPendingHandle().handle).toBe("nike");
    expect(peekResearchPendingHandle().handle).toBe("nike");
    clearResearchPendingHandle();
    expect(peekResearchPendingHandle().handle).toBeNull();
    expect(local.size).toBe(0);
  });

  it("forgets it after an hour", async () => {
    const { peekResearchPendingHandle, RESEARCH_PENDING_TTL_MS } = await import("./researchPendingHandle");
    stashResearchHandleForAfterAuth("nike", true, "instagram", 1_000);
    expect(peekResearchPendingHandle(1_000 + RESEARCH_PENDING_TTL_MS - 1).handle).toBe("nike");
    expect(peekResearchPendingHandle(1_000 + RESEARCH_PENDING_TTL_MS + 1).handle).toBeNull();
  });

  it("captures the creator from the sign-up return link at app start", async () => {
    const { captureResearchIntentFromUrl, peekResearchPendingHandle } = await import("./researchPendingHandle");
    const { parseResearchIntent } = await import("@shared/researchIntent");
    captureResearchIntentFromUrl("?platform=tiktok&creator=jay31976&start=1", parseResearchIntent);
    expect(peekResearchPendingHandle()).toEqual({ handle: "jay31976", autostart: true, platform: "tiktok" });
    captureResearchIntentFromUrl("?foo=bar", parseResearchIntent);
    expect(peekResearchPendingHandle().handle).toBe("jay31976");
  });
});
