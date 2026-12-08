/**
 * "How SpyReels writes" v3 storage (table writing_preferences, migration 0119).
 * Holds the creator's chosen voice and Reel style, pillars for accounts that
 * have no onboarding v2 pillars, and the cached AI-written voice examples.
 *
 * Reads never throw: a missing table or an outage means "nothing saved", so
 * every writer keeps working exactly as before.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { invokeLLM } from "./_core/llm";
import { parseLlmJson } from "./utils/parseLlmJson";
import {
  isStyleKey,
  isVoiceKey,
  normalizePillars,
  parseVoiceExamples,
  voiceExamplesFor,
  writingVoiceLine,
  type StyleKey,
  type VoiceKey,
} from "../shared/writingProfile";

export type WritingPreferences = {
  voice: VoiceKey | null;
  style: StyleKey | null;
  /** Only used for accounts without onboarding v2 pillars. */
  pillars: string[];
};

type Row = {
  voice: string | null;
  style: string | null;
  pillarsJson: unknown;
  examplesKey: string | null;
  examplesJson: unknown;
};

/** WRITES_DIALOG_V2=on (default off). */
export function writesDialogV2On(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.WRITES_DIALOG_V2 ?? "").trim().toLowerCase() === "on";
}

function asJson(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

async function readRow(userId: number): Promise<Row | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const res = await db.execute(
      sql`SELECT voice, style, pillarsJson, examplesKey, examplesJson FROM writing_preferences WHERE userId = ${userId} LIMIT 1`
    );
    const rows = res[0] as unknown as Row[];
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (err) {
    console.warn("[writingPreferences] read_failed", { error: err instanceof Error ? err.message.slice(0, 120) : "error" });
    return null;
  }
}

export async function getWritingPreferences(userId: number): Promise<WritingPreferences | null> {
  const row = await readRow(userId);
  if (!row) return null;
  const pillars = asJson(row.pillarsJson);
  return {
    voice: isVoiceKey(row.voice) ? row.voice : null,
    style: isStyleKey(row.style) ? row.style : null,
    pillars: Array.isArray(pillars) ? normalizePillars(pillars.filter((p): p is string => typeof p === "string")) : [],
  };
}

/** Writes one field; throws so the dialog can show "Couldn't save". */
async function upsertField(
  userId: number,
  field: "voice" | "style" | "pillarsJson" | "examples",
  value: string | null,
  examplesKey?: string
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (field === "voice") {
    await db.execute(sql`INSERT INTO writing_preferences (userId, voice) VALUES (${userId}, ${value}) ON DUPLICATE KEY UPDATE voice = VALUES(voice)`);
  } else if (field === "style") {
    await db.execute(sql`INSERT INTO writing_preferences (userId, style) VALUES (${userId}, ${value}) ON DUPLICATE KEY UPDATE style = VALUES(style)`);
  } else if (field === "pillarsJson") {
    await db.execute(sql`INSERT INTO writing_preferences (userId, pillarsJson) VALUES (${userId}, ${value}) ON DUPLICATE KEY UPDATE pillarsJson = VALUES(pillarsJson)`);
  } else {
    await db.execute(
      sql`INSERT INTO writing_preferences (userId, examplesKey, examplesJson) VALUES (${userId}, ${examplesKey ?? null}, ${value}) ON DUPLICATE KEY UPDATE examplesKey = VALUES(examplesKey), examplesJson = VALUES(examplesJson)`
    );
  }
}

export async function saveWritingVoice(userId: number, voice: VoiceKey): Promise<void> {
  await upsertField(userId, "voice", voice);
}

export async function saveWritingStyle(userId: number, style: StyleKey): Promise<void> {
  await upsertField(userId, "style", style);
}

export async function saveLegacyWritingPillars(userId: number, pillars: readonly string[]): Promise<void> {
  await upsertField(userId, "pillarsJson", JSON.stringify(normalizePillars(pillars)));
}

/**
 * The line every writer adds to the creator's brand description. Null when the
 * switch is off or nothing is saved. Never throws.
 */
export async function loadWritingVoiceLine(
  userId: number,
  opts: { includeStyle?: boolean; includePillars?: boolean } = {}
): Promise<string | null> {
  if (!writesDialogV2On()) return null;
  const prefs = await getWritingPreferences(userId);
  return writingVoiceLine(prefs, opts);
}

const EXAMPLES_MODEL = "claude-haiku-4-5-20251001";

/**
 * One opening line in each voice for this creator's niche. Cached per profile
 * (key changes when niche, audience or pillars change), so it is written once.
 * Returns null on failure: the dialog then shows the voices without examples.
 */
export async function getVoiceExamples(
  userId: number,
  input: { key: string; niche: string | null; audience: string | null; pillars: readonly string[] },
  deps: { llm?: typeof invokeLLM } = {}
): Promise<Record<VoiceKey, string> | null> {
  const row = await readRow(userId);
  if (row?.examplesKey === input.key) {
    const cached = parseVoiceExamples(asJson(row.examplesJson));
    if (cached) return cached;
  }
  const topic = [input.niche, ...input.pillars.slice(0, 3)].filter(Boolean).join("; ");
  if (!topic && !input.audience) return null;
  try {
    const response = await (deps.llm ?? invokeLLM)({
      model: EXAMPLES_MODEL,
      maxTokens: 220,
      temperature: 0.6,
      timeoutMs: 12_000,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            'You write one short Reel opening line (under 90 characters) in each of three voices for a creator. "direct": direct and practical. "conversational": conversational and clear, first person. "bold": bold and punchy, challenges a belief. Stay strictly in the creator\'s topic. No hashtags, no emojis, no quotes. Return ONLY JSON: {"direct":"...","conversational":"...","bold":"..."}',
        },
        {
          role: "user",
          content: `Topic: ${topic.slice(0, 300) || "(not set)"}\nAudience: ${(input.audience ?? "").slice(0, 200) || "(not set)"}`,
        },
      ],
    });
    const raw = String(response.choices[0]?.message?.content ?? "");
    const parsed = parseVoiceExamples(parseLlmJson<Record<string, unknown>>(raw, {}));
    if (!parsed) return null;
    await upsertField(userId, "examples", JSON.stringify(parsed), input.key).catch(() => {});
    return parsed;
  } catch (err) {
    console.warn("[writingPreferences] examples_failed", { error: err instanceof Error ? err.message.slice(0, 120) : "error" });
    return null;
  }
}

/** Free fallback examples (no AI), used only when a niche is known. */
export function templateVoiceExamples(niche: string | null): Record<VoiceKey, string> | null {
  return niche ? voiceExamplesFor(niche) : null;
}
