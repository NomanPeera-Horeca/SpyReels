import { describe, expect, it, vi } from "vitest";
import { startPreviewElement } from "./previewPlayStart";

function notAllowed() {
  const e = new Error("The request is not allowed by the user agent");
  e.name = "NotAllowedError";
  return e;
}

describe("startPreviewElement (PREVIEW_PLAY_IOS_FIX)", () => {
  it("plays with sound when the browser allows it", async () => {
    const v = { paused: true, muted: false, play: vi.fn(async () => undefined) };
    await expect(startPreviewElement(v)).resolves.toEqual({ ok: true, muted: false });
    expect(v.play).toHaveBeenCalledTimes(1);
  });

  it("retries muted when iPhone refuses play with sound outside the tap", async () => {
    const v = {
      paused: true,
      muted: false,
      play: vi.fn(async function (this: void) {
        if (!v.muted) throw notAllowed();
      }),
    };
    await expect(startPreviewElement(v)).resolves.toEqual({ ok: true, muted: true });
    expect(v.play).toHaveBeenCalledTimes(2);
  });

  it("reports a failure instead of hanging when even muted play is refused", async () => {
    const v = { paused: true, muted: false, play: vi.fn(async () => { throw notAllowed(); }) };
    await expect(startPreviewElement(v)).resolves.toEqual({
      ok: false,
      reason: "muted_play_rejected",
      errorName: "NotAllowedError",
    });
  });

  it("does not retry muted for other errors (e.g. unsupported source)", async () => {
    const err = new Error("no source");
    err.name = "NotSupportedError";
    const v = { paused: true, muted: false, play: vi.fn(async () => { throw err; }) };
    await expect(startPreviewElement(v)).resolves.toEqual({
      ok: false,
      reason: "play_promise_rejected",
      errorName: "NotSupportedError",
    });
    expect(v.play).toHaveBeenCalledTimes(1);
  });
});
