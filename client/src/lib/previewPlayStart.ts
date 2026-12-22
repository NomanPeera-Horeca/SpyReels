/**
 * Start a preview <video> in a way that also works on iPhone/Safari
 * (PREVIEW_PLAY_IOS_FIX, off by default).
 *
 * Why previews never started on Safari: the inline player only called play()
 * from `loadeddata`. iOS does not load video data until something calls play(),
 * so `loadeddata` never fired and nothing happened (0 of 77 Safari plays in 30
 * days, no error either). Also, play() runs after an async link lookup, outside
 * the user's tap, so iOS may refuse it with sound.
 *
 * This helper:
 * - is called as soon as the element mounts (and again on loadedmetadata /
 *   canplay), so loading actually starts on iOS;
 * - if the browser refuses play with sound (NotAllowedError), retries muted,
 *   which iOS always allows for inline video; the viewer can unmute;
 * - reports the outcome once per attempt.
 */

export type PlayableElement = {
  paused: boolean;
  muted: boolean;
  play: () => Promise<void> | void;
};

export type PlayStartOutcome =
  | { ok: true; muted: boolean }
  | { ok: false; reason: "play_promise_rejected" | "muted_play_rejected"; errorName: string | null };

function errorName(err: unknown): string | null {
  if (err && typeof err === "object" && "name" in err) {
    const n = (err as { name?: unknown }).name;
    return typeof n === "string" ? n : null;
  }
  return null;
}

/** Calls play(); on a sound/autoplay refusal, retries once muted. Never throws. */
export async function startPreviewElement(v: PlayableElement): Promise<PlayStartOutcome> {
  try {
    await v.play();
    return { ok: true, muted: v.muted };
  } catch (err) {
    const name = errorName(err);
    if (name !== "NotAllowedError" || v.muted) {
      return { ok: false, reason: "play_promise_rejected", errorName: name };
    }
    try {
      v.muted = true;
      await v.play();
      return { ok: true, muted: true };
    } catch (err2) {
      return { ok: false, reason: "muted_play_rejected", errorName: errorName(err2) };
    }
  }
}

/** How long a mounted preview may sit without starting before we call it failed. */
export const PREVIEW_START_TIMEOUT_MS = 10_000;
