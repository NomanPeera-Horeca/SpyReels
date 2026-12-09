/**
 * VIRAL_HIDE_NO_SPEECH=on (default off): Viral Videos stops suggesting videos
 * we already know have no speech (music or visuals only). Remake needs spoken
 * words, so these always failed with "We couldn't find any spoken audio".
 * Only videos Deepgram has confirmed as no-speech are hidden; unknown videos
 * stay. Never throws: on any problem the list is returned unchanged.
 */
import type { ViralPost } from "@shared/viralPosts";
import { findNoSpeechVideos, speechKeyOf } from "../transcripts/sharedTranscriptStore";

export function hideNoSpeechOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.VIRAL_HIDE_NO_SPEECH ?? "").trim().toLowerCase() === "on";
}

/** Drops the posts whose key is in `noSpeech`. Pure; exported for tests. */
export function withoutNoSpeech<T extends { platform: string; sourceId: string }>(
  items: readonly T[],
  noSpeech: ReadonlySet<string>
): T[] {
  if (noSpeech.size === 0) return [...items];
  return items.filter(p => !noSpeech.has(speechKeyOf(p.platform, p.sourceId)));
}

export async function dropNoSpeechPosts<T extends Pick<ViralPost, "platform" | "sourceId">>(
  items: readonly T[],
  deps: { find?: typeof findNoSpeechVideos } = {}
): Promise<T[]> {
  if (!hideNoSpeechOn() || items.length === 0) return [...items];
  const noSpeech = await (deps.find ?? findNoSpeechVideos)(items);
  const kept = withoutNoSpeech(items, noSpeech);
  if (kept.length !== items.length) {
    console.info("[viralPosts] no_speech_hidden", { shown: kept.length, hidden: items.length - kept.length });
  }
  return kept;
}
