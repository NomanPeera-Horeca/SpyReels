/**
 * Customer creator scans on the durable queue (step 2 of moving heavy work
 * off the web server).
 *
 * Off by default. DURABLE_QUEUE_CREATOR_SCAN_ENABLED=true plus
 * DURABLE_QUEUE_CREATOR_SCAN_ROLLOUT_PERCENT (0-100, keyed per user) send a
 * share of Instagram, TikTok and YouTube scans to the worker instead of
 * running them inside the web process. Everything the customer sees is
 * unchanged: the scan row is created and seeded on the web as before, and the
 * page polls the same row for progress.
 *
 * Safety rules:
 * - A scan records its own failures on its row, so the queue job retries only
 *   when the worker dies mid-scan (maxAttempts 2). That avoids paying the data
 *   provider twice for an ordinary failure.
 * - Before running, the worker checks the scan is still pending or running, so
 *   a finished, failed or swept scan is never started again.
 * - If the job cannot be queued, the scan runs on the web as it does today.
 */
import { eq } from "drizzle-orm";
import { scrapeJobs, tiktokScrapeJobs, youtubeScrapeJobs } from "../../drizzle/schema";
import { getDb } from "../db";
import { dispatchPilotJob } from "./dispatch";

export type CreatorScanPlatform = "instagram" | "tiktok" | "youtube";

export type CreatorScanPayload = {
  platform: CreatorScanPlatform;
  jobId: number;
  userId: number;
  /** TikTok and YouTube only. */
  workspaceId?: string;
  handle: string;
  timeframeDays: number;
  /** TikTok and YouTube: replace videos seeded from recent research. */
  replaceExisting?: boolean;
};

export const CREATOR_SCAN_MAX_ATTEMPTS = 2;

export function creatorScanIdempotencyKey(p: Pick<CreatorScanPayload, "platform" | "jobId">): string {
  return `creator_scan:${p.platform}:${p.jobId}`;
}

/**
 * Queue the scan for the worker when the rollout says so, otherwise run it in
 * this process. Never throws for queue problems: it falls back to inline.
 */
export async function startCreatorScan(input: {
  payload: CreatorScanPayload;
  rolloutKey: string;
  runInline: () => Promise<void>;
}): Promise<"durable" | "inline"> {
  const { payload } = input;
  const onInlineError = (error: unknown) =>
    console.error(`[creatorScan] ${payload.platform} job ${payload.jobId} failed inline:`, error);
  try {
    const mode = await dispatchPilotJob({
      jobType: "creator_scan",
      idempotencyKey: creatorScanIdempotencyKey(payload),
      payload,
      maxAttempts: CREATOR_SCAN_MAX_ATTEMPTS,
      rolloutKey: input.rolloutKey,
      runInline: input.runInline,
      onInlineError,
    });
    console.info(`[creatorScan] ${payload.platform} job ${payload.jobId} mode=${mode}`);
    return mode;
  } catch (error) {
    console.error(
      `[creatorScan] ${payload.platform} job ${payload.jobId} could not be queued; running inline`,
      error
    );
    void input.runInline().catch(onInlineError);
    return "inline";
  }
}

const ACTIVE_STATUSES = new Set(["pending", "running"]);

async function readScanStatus(p: CreatorScanPayload): Promise<string | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const table =
    p.platform === "instagram" ? scrapeJobs : p.platform === "tiktok" ? tiktokScrapeJobs : youtubeScrapeJobs;
  const rows = await db
    .select({ status: table.status })
    .from(table)
    .where(eq(table.id, p.jobId))
    .limit(1);
  return rows[0]?.status == null ? null : String(rows[0].status);
}

export type CreatorScanRunners = {
  instagram: (p: CreatorScanPayload) => Promise<void>;
  tiktok: (p: CreatorScanPayload) => Promise<void>;
  youtube: (p: CreatorScanPayload) => Promise<void>;
};

export async function defaultCreatorScanRunners(): Promise<CreatorScanRunners> {
  return {
    instagram: async (p) => {
      const { runScrapeJobInner } = await import("../routers/scrapeRouter");
      await runScrapeJobInner(p.jobId, p.userId, p.handle, p.timeframeDays);
    },
    tiktok: async (p) => {
      if (!p.workspaceId) throw new Error(`creator_scan tiktok job ${p.jobId} missing workspaceId`);
      const { runTikTokScrapeJob } = await import("../tiktokScrape/runJob");
      await runTikTokScrapeJob(p.jobId, p.userId, p.workspaceId, p.handle, {
        timeframeDays: p.timeframeDays,
        replaceExisting: Boolean(p.replaceExisting),
        // creator_scan jobs only come from a user starting a research.
        refundOnFailure: true,
      });
    },
    youtube: async (p) => {
      if (!p.workspaceId) throw new Error(`creator_scan youtube job ${p.jobId} missing workspaceId`);
      const { runYouTubeScrapeJob } = await import("../youtubeScrape/runJob");
      await runYouTubeScrapeJob(p.jobId, p.userId, p.workspaceId, p.handle, {
        timeframeDays: p.timeframeDays,
        replaceExisting: Boolean(p.replaceExisting),
        // creator_scan jobs only come from a user starting a research.
        refundOnFailure: true,
      });
    },
  };
}

export function parseCreatorScanPayload(raw: unknown): CreatorScanPayload {
  const p = raw as Partial<CreatorScanPayload> | null;
  const platform = p?.platform;
  if (platform !== "instagram" && platform !== "tiktok" && platform !== "youtube") {
    throw new Error("creator_scan payload has no valid platform");
  }
  const jobId = Number(p?.jobId);
  const userId = Number(p?.userId);
  const timeframeDays = Number(p?.timeframeDays ?? 30);
  const handle = typeof p?.handle === "string" ? p.handle : "";
  if (!Number.isSafeInteger(jobId) || jobId <= 0 || !Number.isSafeInteger(userId) || !handle) {
    throw new Error("creator_scan payload is missing jobId, userId or handle");
  }
  return {
    platform,
    jobId,
    userId,
    workspaceId: typeof p?.workspaceId === "string" ? p.workspaceId : undefined,
    handle,
    timeframeDays: Number.isFinite(timeframeDays) && timeframeDays > 0 ? timeframeDays : 30,
    replaceExisting: Boolean(p?.replaceExisting),
  };
}

/**
 * Worker side. Returns what happened instead of throwing for scan failures,
 * so the queue does not retry a scan that already recorded its own outcome.
 */
export async function runCreatorScanJob(
  rawPayload: unknown,
  deps: { readStatus?: (p: CreatorScanPayload) => Promise<string | null>; runners?: CreatorScanRunners } = {}
): Promise<"ran" | "skipped" | "scan_failed"> {
  const payload = parseCreatorScanPayload(rawPayload);
  const status = await (deps.readStatus ?? readScanStatus)(payload);
  if (status == null || !ACTIVE_STATUSES.has(status)) {
    console.info(
      `[creatorScan] skip ${payload.platform} job ${payload.jobId}: status=${status ?? "missing"}`
    );
    return "skipped";
  }
  const runners = deps.runners ?? (await defaultCreatorScanRunners());
  const startedAt = Date.now();
  try {
    await runners[payload.platform](payload);
    console.info(
      `[creatorScan] done ${payload.platform} job ${payload.jobId} ms=${Date.now() - startedAt}`
    );
    return "ran";
  } catch (error) {
    console.error(`[creatorScan] ${payload.platform} job ${payload.jobId} failed on worker:`, error);
    return "scan_failed";
  }
}
