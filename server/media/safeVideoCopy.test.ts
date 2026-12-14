import http from "node:http";
import type { AddressInfo } from "node:net";
import { stat } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  copyVideoToR2,
  defaultVideoCopyDeps,
  safeVideoCopyEnabled,
  videoCopyConcurrency,
  videoCopySlotsForTests,
  type VideoCopyDeps,
} from "./safeVideoCopy";

const MB = 1024 * 1024;

/** Local server. /v/<mb>?len=0 omits Content-Length (chunked). Tracks bytes actually sent. */
let server: http.Server;
let base = "";
const sent: Record<string, number> = {};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/missing") {
      res.writeHead(404);
      res.end("nope");
      return;
    }
    const size = Number(u.pathname.split("/")[2]) * MB;
    const id = u.searchParams.get("id") ?? u.pathname;
    sent[id] = 0;
    const headers: Record<string, string | number> = { "content-type": "video/mp4" };
    if (u.searchParams.get("len") !== "0") headers["content-length"] = size;
    res.writeHead(200, headers);
    const chunk = Buffer.alloc(64 * 1024, 7);
    const pump = () => {
      while (sent[id] < size && !res.destroyed) {
        const n = Math.min(chunk.length, size - sent[id]);
        sent[id] += n;
        if (!res.write(n === chunk.length ? chunk : chunk.subarray(0, n))) {
          res.once("drain", pump);
          return;
        }
      }
      res.end();
    };
    pump();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  delete process.env.VIDEO_COPY_CONCURRENCY;
});

/** Real downloader, fake upload that records the temp file's size. */
async function depsRecordingUploads(uploads: Array<{ key: string; size: number }>): Promise<VideoCopyDeps> {
  const real = await defaultVideoCopyDeps();
  return {
    openStream: real.openStream,
    upload: async (key, filePath) => {
      uploads.push({ key, size: (await stat(filePath)).size });
      return `https://r2.example/${key}`;
    },
  };
}

describe("safe video copy switch", () => {
  it("is off unless SAFE_VIDEO_COPY is set", () => {
    expect(safeVideoCopyEnabled({})).toBe(false);
    expect(safeVideoCopyEnabled({ SAFE_VIDEO_COPY: "false" })).toBe(false);
    expect(safeVideoCopyEnabled({ SAFE_VIDEO_COPY: "true" })).toBe(true);
    expect(safeVideoCopyEnabled({ SAFE_VIDEO_COPY: "1" })).toBe(true);
  });

  it("defaults to one copy at a time and caps at 4", () => {
    expect(videoCopyConcurrency({})).toBe(1);
    expect(videoCopyConcurrency({ VIDEO_COPY_CONCURRENCY: "3" })).toBe(3);
    expect(videoCopyConcurrency({ VIDEO_COPY_CONCURRENCY: "50" })).toBe(4);
    expect(videoCopyConcurrency({ VIDEO_COPY_CONCURRENCY: "abc" })).toBe(1);
  });
});

describe("copyVideoToR2", () => {
  it("copies a normal video through a temp file and uploads it", async () => {
    const uploads: Array<{ key: string; size: number }> = [];
    const r = await copyVideoToR2({
      key: "reel-videos/ok.mp4",
      sourceUrl: `${base}/v/3`,
      maxBytes: 10 * MB,
      timeoutMs: 10_000,
      label: "test",
      deps: await depsRecordingUploads(uploads),
    });
    expect(r.outcome).toBe("copied");
    expect(r.url).toBe("https://r2.example/reel-videos/ok.mp4");
    expect(r.bytes).toBe(3 * MB);
    expect(uploads).toEqual([{ key: "reel-videos/ok.mp4", size: 3 * MB }]);
  });

  it("refuses an oversize video from its Content-Length without downloading it", async () => {
    const uploads: Array<{ key: string; size: number }> = [];
    const r = await copyVideoToR2({
      key: "reel-videos/big.mp4",
      sourceUrl: `${base}/v/200?id=big-len`,
      maxBytes: 10 * MB,
      timeoutMs: 10_000,
      label: "test",
      deps: await depsRecordingUploads(uploads),
    });
    expect(r.outcome).toBe("too_large");
    expect(uploads).toEqual([]);
    // Far less than 200 MB left the server before we hung up.
    expect(sent["big-len"]).toBeLessThan(50 * MB);
  });

  it("stops an oversize video with no Content-Length as soon as it passes the cap", async () => {
    const uploads: Array<{ key: string; size: number }> = [];
    const r = await copyVideoToR2({
      key: "reel-videos/big2.mp4",
      sourceUrl: `${base}/v/200?len=0&id=big-chunked`,
      maxBytes: 10 * MB,
      timeoutMs: 10_000,
      label: "test",
      deps: await depsRecordingUploads(uploads),
    });
    expect(r.outcome).toBe("too_large");
    expect(r.bytes).toBeGreaterThan(10 * MB);
    expect(r.bytes).toBeLessThan(11 * MB);
    expect(uploads).toEqual([]);
  });

  it("reports an HTTP error without uploading", async () => {
    const uploads: Array<{ key: string; size: number }> = [];
    const r = await copyVideoToR2({
      key: "reel-videos/missing.mp4",
      sourceUrl: `${base}/missing`,
      maxBytes: 10 * MB,
      timeoutMs: 10_000,
      label: "test",
      deps: await depsRecordingUploads(uploads),
    });
    expect(r.outcome).toBe("http_error");
    expect(r.detail).toBe("404");
    expect(uploads).toEqual([]);
  });

  it("reports an upload failure as failed, not as a crash", async () => {
    const real = await defaultVideoCopyDeps();
    const r = await copyVideoToR2({
      key: "reel-videos/upfail.mp4",
      sourceUrl: `${base}/v/1`,
      maxBytes: 10 * MB,
      timeoutMs: 10_000,
      label: "test",
      deps: { openStream: real.openStream, upload: async () => { throw new Error("R2 down"); } },
    });
    expect(r.outcome).toBe("failed");
    expect(r.detail).toBe("R2_down");
  });

  it("runs one copy at a time by default", async () => {
    const real = await defaultVideoCopyDeps();
    let inUpload = 0;
    let maxInUpload = 0;
    const deps: VideoCopyDeps = {
      openStream: real.openStream,
      upload: async (key) => {
        inUpload++;
        maxInUpload = Math.max(maxInUpload, inUpload);
        await new Promise((r) => setTimeout(r, 30));
        inUpload--;
        return `https://r2.example/${key}`;
      },
    };
    const results = await Promise.all(
      [1, 2, 3].map((i) =>
        copyVideoToR2({
          key: `reel-videos/c${i}.mp4`,
          sourceUrl: `${base}/v/1?id=c${i}`,
          maxBytes: 10 * MB,
          timeoutMs: 10_000,
          label: "test",
          deps,
        })
      )
    );
    expect(results.map((r) => r.outcome)).toEqual(["copied", "copied", "copied"]);
    expect(maxInUpload).toBe(1);
    expect(videoCopySlotsForTests()).toEqual({ active: 0, waiting: 0 });
  });

  it("never logs the signed part of the source URL", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await copyVideoToR2({
      key: "reel-videos/log.mp4",
      sourceUrl: `${base}/v/1?id=log&oh=SECRET_SIGNATURE`,
      maxBytes: 10 * MB,
      timeoutMs: 10_000,
      label: "test",
      deps: await depsRecordingUploads([]),
    });
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("[videoCopy]"));
    expect(line).toContain("outcome=copied");
    expect(line).not.toContain("SECRET_SIGNATURE");
  });
});
