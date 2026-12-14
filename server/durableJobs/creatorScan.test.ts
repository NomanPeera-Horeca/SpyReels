import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueDurableJob = vi.fn();
vi.mock("./queue", () => ({ enqueueDurableJob: (...args: unknown[]) => enqueueDurableJob(...args) }));

import {
  CREATOR_SCAN_MAX_ATTEMPTS,
  creatorScanIdempotencyKey,
  parseCreatorScanPayload,
  runCreatorScanJob,
  startCreatorScan,
  type CreatorScanPayload,
  type CreatorScanRunners,
} from "./creatorScan";
import { isPilotQueueEnabled } from "./dispatch";

const FLAG = "DURABLE_QUEUE_CREATOR_SCAN_ENABLED";
const PERCENT = "DURABLE_QUEUE_CREATOR_SCAN_ROLLOUT_PERCENT";

const igPayload: CreatorScanPayload = {
  platform: "instagram",
  jobId: 2005,
  userId: 42,
  handle: "creator",
  timeframeDays: 180,
};

beforeEach(() => {
  enqueueDurableJob.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  delete process.env[FLAG];
  delete process.env[PERCENT];
  vi.restoreAllMocks();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("creator_scan rollout switch", () => {
  it("is off by default", () => {
    expect(isPilotQueueEnabled("creator_scan", "42")).toBe(false);
  });

  it("needs both the switch and a rollout percent", () => {
    process.env[FLAG] = "true";
    expect(isPilotQueueEnabled("creator_scan", "42")).toBe(false);
    process.env[PERCENT] = "100";
    expect(isPilotQueueEnabled("creator_scan", "42")).toBe(true);
    expect(isPilotQueueEnabled("creator_scan", undefined)).toBe(false);
  });
});

describe("startCreatorScan", () => {
  it("runs inline when the rollout is off", async () => {
    const runInline = vi.fn().mockResolvedValue(undefined);
    const mode = await startCreatorScan({ payload: igPayload, rolloutKey: "42", runInline });
    await flush();
    expect(mode).toBe("inline");
    expect(runInline).toHaveBeenCalledTimes(1);
    expect(enqueueDurableJob).not.toHaveBeenCalled();
  });

  it("queues for the worker with a stable key and 2 attempts when rolled out", async () => {
    process.env[FLAG] = "true";
    process.env[PERCENT] = "100";
    enqueueDurableJob.mockResolvedValue(undefined);
    const runInline = vi.fn().mockResolvedValue(undefined);
    const mode = await startCreatorScan({ payload: igPayload, rolloutKey: "42", runInline });
    await flush();
    expect(mode).toBe("durable");
    expect(runInline).not.toHaveBeenCalled();
    expect(enqueueDurableJob).toHaveBeenCalledWith({
      jobType: "creator_scan",
      idempotencyKey: "creator_scan:instagram:2005",
      payload: igPayload,
      maxAttempts: CREATOR_SCAN_MAX_ATTEMPTS,
    });
    expect(CREATOR_SCAN_MAX_ATTEMPTS).toBe(2);
  });

  it("falls back to running inline when the job cannot be queued", async () => {
    process.env[FLAG] = "true";
    process.env[PERCENT] = "100";
    enqueueDurableJob.mockRejectedValue(new Error("db down"));
    const runInline = vi.fn().mockResolvedValue(undefined);
    const mode = await startCreatorScan({ payload: igPayload, rolloutKey: "42", runInline });
    await flush();
    expect(mode).toBe("inline");
    expect(runInline).toHaveBeenCalledTimes(1);
  });

  it("does not throw when the inline scan fails", async () => {
    const runInline = vi.fn().mockRejectedValue(new Error("scan blew up"));
    await expect(startCreatorScan({ payload: igPayload, rolloutKey: "42", runInline })).resolves.toBe("inline");
    await flush();
  });
});

describe("runCreatorScanJob (worker side)", () => {
  const makeRunners = () => {
    const calls: CreatorScanPayload[] = [];
    const run = async (p: CreatorScanPayload) => {
      calls.push(p);
    };
    const runners: CreatorScanRunners = { instagram: run, tiktok: run, youtube: run };
    return { calls, runners };
  };

  it("runs a scan that is still pending or running", async () => {
    for (const status of ["pending", "running"]) {
      const { calls, runners } = makeRunners();
      const r = await runCreatorScanJob(igPayload, { readStatus: async () => status, runners });
      expect(r).toBe("ran");
      expect(calls).toEqual([{ ...igPayload, workspaceId: undefined, replaceExisting: false }]);
    }
  });

  it("never re-runs a finished, failed or missing scan", async () => {
    for (const status of ["completed", "failed", null]) {
      const { calls, runners } = makeRunners();
      const r = await runCreatorScanJob(igPayload, { readStatus: async () => status, runners });
      expect(r).toBe("skipped");
      expect(calls).toEqual([]);
    }
  });

  it("reports a scan failure without throwing, so the queue does not pay for it twice", async () => {
    const boom = async () => {
      throw new Error("provider 500");
    };
    const runners: CreatorScanRunners = { instagram: boom, tiktok: boom, youtube: boom };
    await expect(
      runCreatorScanJob(igPayload, { readStatus: async () => "running", runners })
    ).resolves.toBe("scan_failed");
  });

  it("sends each platform to its own runner", async () => {
    const seen: string[] = [];
    const runners: CreatorScanRunners = {
      instagram: async () => void seen.push("instagram"),
      tiktok: async () => void seen.push("tiktok"),
      youtube: async () => void seen.push("youtube"),
    };
    for (const platform of ["tiktok", "youtube"] as const) {
      await runCreatorScanJob(
        { ...igPayload, platform, workspaceId: "ws1" },
        { readStatus: async () => "pending", runners }
      );
    }
    expect(seen).toEqual(["tiktok", "youtube"]);
  });
});

describe("payload parsing", () => {
  it("rejects bad payloads", () => {
    expect(() => parseCreatorScanPayload({ ...igPayload, platform: "facebook" })).toThrow();
    expect(() => parseCreatorScanPayload({ ...igPayload, jobId: 0 })).toThrow();
    expect(() => parseCreatorScanPayload({ ...igPayload, handle: "" })).toThrow();
    expect(() => parseCreatorScanPayload(null)).toThrow();
  });

  it("builds one key per platform and scan", () => {
    expect(creatorScanIdempotencyKey({ platform: "tiktok", jobId: 7 })).toBe("creator_scan:tiktok:7");
  });
});
