/**
 * Safe video copy to R2 (SAFE_VIDEO_COPY switch, off by default).
 *
 * The old copy path downloaded the whole video into memory and only then
 * checked its size. One long video needs about twice its size in RAM, so two
 * long videos at once could push a 2 GB server over its limit (the web and
 * worker out-of-memory restarts on Nov 16 to Dec 9).
 *
 * This path:
 * - refuses a file whose Content-Length is over the cap before downloading it,
 * - counts bytes while downloading and stops the moment the cap is passed,
 * - writes to a temp file instead of RAM, then streams the file to storage,
 * - lets only a fixed number of copies run at once per process (default 1),
 * - logs one line per video with its size and outcome.
 */
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { storagePutFromFile } from "../storage";

export function safeVideoCopyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true|on|yes)$/i.test((env.SAFE_VIDEO_COPY ?? "").trim());
}

export function videoCopyConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number.parseInt((env.VIDEO_COPY_CONCURRENCY ?? "").trim(), 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 4);
}

// ---------------------------------------------------------------------------
// Per-process limit on simultaneous copies.
// ---------------------------------------------------------------------------

let active = 0;
const waiting: Array<() => void> = [];

export async function withVideoCopySlot<T>(fn: () => Promise<T>): Promise<T> {
  const limit = videoCopyConcurrency();
  if (active >= limit) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  active++;
  try {
    return await fn();
  } finally {
    active--;
    const next = waiting.shift();
    if (next) next();
  }
}

export function videoCopySlotsForTests(): { active: number; waiting: number } {
  return { active, waiting: waiting.length };
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

export type VideoCopyOutcome = "copied" | "too_large" | "http_error" | "failed";

export interface VideoCopyResult {
  outcome: VideoCopyOutcome;
  url?: string;
  bytes: number;
  ms: number;
  detail?: string;
}

export interface SourceResponseInfo {
  statusCode: number;
  contentLength: number | null;
}

export interface VideoCopyDeps {
  /** Opens the download as a stream. Must emit "response" with status and headers. */
  openStream: (url: string, timeoutMs: number) => Readable;
  /** Streams a local file to storage and returns its public URL. */
  upload: (key: string, filePath: string, contentType: string) => Promise<string>;
}

class TooLargeError extends Error {
  constructor(readonly bytes: number) {
    super("video over size cap");
  }
}

class HttpStatusError extends Error {
  constructor(readonly statusCode: number) {
    super(`HTTP ${statusCode}`);
  }
}

export async function defaultVideoCopyDeps(): Promise<VideoCopyDeps> {
  const { gotScraping } = await import("got-scraping");
  return {
    openStream: (url, timeoutMs) =>
      gotScraping.stream({
        url,
        timeout: { request: timeoutMs },
        retry: { limit: 0 },
        throwHttpErrors: false,
      }) as unknown as Readable,
    upload: async (key, filePath, contentType) =>
      (await storagePutFromFile(key, filePath, contentType)).url,
  };
}

function readResponseInfo(res: unknown): SourceResponseInfo {
  const r = res as { statusCode?: number; headers?: Record<string, unknown> };
  const raw = r.headers?.["content-length"];
  const len = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
  return {
    statusCode: typeof r.statusCode === "number" ? r.statusCode : 0,
    contentLength: Number.isFinite(len) ? len : null,
  };
}

/** Logs only the host so signed CDN query strings never reach the logs. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

export async function copyVideoToR2(opts: {
  key: string;
  sourceUrl: string;
  maxBytes: number;
  timeoutMs: number;
  label: string;
  deps?: VideoCopyDeps;
}): Promise<VideoCopyResult> {
  return withVideoCopySlot(async () => {
    const startedAt = Date.now();
    let bytes = 0;
    let tmpDir: string | null = null;
    let stopReason: TooLargeError | HttpStatusError | null = null;
    const finish = (r: Omit<VideoCopyResult, "bytes" | "ms">): VideoCopyResult => {
      const result = { ...r, bytes, ms: Date.now() - startedAt };
      console.log(
        `[videoCopy] ${opts.label} key=${opts.key} outcome=${result.outcome} mb=${(bytes / 1048576).toFixed(1)} ms=${result.ms} host=${hostOf(opts.sourceUrl)}${result.detail ? ` detail=${result.detail}` : ""}`
      );
      return result;
    };

    try {
      const deps = opts.deps ?? (await defaultVideoCopyDeps());
      tmpDir = await mkdtemp(path.join(tmpdir(), "video-copy-"));
      const filePath = path.join(tmpDir, "video.mp4");

      const source = deps.openStream(opts.sourceUrl, opts.timeoutMs);
      source.once("response", (res: unknown) => {
        const info = readResponseInfo(res);
        if (info.statusCode !== 200) {
          stopReason = new HttpStatusError(info.statusCode);
          source.destroy(stopReason);
        } else if (info.contentLength !== null && info.contentLength > opts.maxBytes) {
          stopReason = new TooLargeError(info.contentLength);
          source.destroy(stopReason);
        }
      });

      const counter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          bytes += chunk.length;
          if (bytes > opts.maxBytes) {
            stopReason = new TooLargeError(bytes);
            cb(stopReason);
            return;
          }
          cb(null, chunk);
        },
      });

      try {
        await pipeline(source, counter, createWriteStream(filePath));
      } catch (err) {
        // The download library wraps errors raised inside it, so the reason
        // we stopped is kept here rather than read back from the error.
        throw stopReason ?? err;
      }
      if (stopReason) throw stopReason;
      const url = await deps.upload(opts.key, filePath, "video/mp4");
      return finish({ outcome: "copied", url });
    } catch (err) {
      if (err instanceof TooLargeError) {
        return finish({ outcome: "too_large", detail: `over_${Math.round(opts.maxBytes / 1048576)}mb` });
      }
      if (err instanceof HttpStatusError) {
        return finish({ outcome: "http_error", detail: String(err.statusCode) });
      }
      const msg = err instanceof Error ? err.message : String(err);
      return finish({ outcome: "failed", detail: msg.slice(0, 120).replace(/\s+/g, "_") });
    } finally {
      if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}
