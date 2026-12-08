/**
 * "How SpyReels writes" (Figma page 25): pure helpers shared by the dialog,
 * the preferences endpoint and the one-time profile cleanup.
 *
 * The old dialog showed restaurant sample text to everyone, and Save wrote
 * the sample pillars ("Profit levers, Menu design, Ops systems, Buildouts")
 * and a placeholder audience into the person's profile. These helpers spot
 * and remove that text, and write voice examples for the person's own niche.
 */

export const SAMPLE_PILLAR_NAMES = ["Profit levers", "Menu design", "Ops systems", "Buildouts"] as const;

/** The audience sentence the old dialog saved when nobody edited it. */
export const SAMPLE_AUDIENCE =
  "You create content for your ideal customers who want to get a clear next step from every Reel.";

const SAMPLE_PILLARS_RE =
  /\s*Content pillars: Profit levers, Menu design, Ops systems, Buildouts(?:, ([^.]*))?\./;

/** Removes the sample pillars sentence; keeps any pillars the person added after them. */
export function stripSamplePillars(description: string | null | undefined): string | null {
  if (description == null) return null;
  const out = description
    .replace(SAMPLE_PILLARS_RE, (_m, extra: string | undefined) =>
      extra && extra.trim() ? ` Content pillars: ${extra.trim()}.` : ""
    )
    .trim();
  return out.length ? out : null;
}

export function isSampleAudience(audience: string | null | undefined): boolean {
  return (audience ?? "").trim() === SAMPLE_AUDIENCE;
}

/** Placeholder audiences that mean "not set". */
export function cleanAudience(audience: string | null | undefined): string | null {
  const a = (audience ?? "").trim();
  if (!a || isSampleAudience(a) || a.toLowerCase() === "general audience") return null;
  return a;
}

/** For the cleanup: the profile change needed, or null when the row is already clean. */
export function sampleProfileCleanupPatch(row: {
  businessDescription: string | null;
  targetAudience: string | null;
}): { businessDescription?: string | null; targetAudience?: string | null } | null {
  const patch: { businessDescription?: string | null; targetAudience?: string | null } = {};
  const desc = stripSamplePillars(row.businessDescription);
  if ((row.businessDescription ?? null) !== desc && row.businessDescription != null) {
    patch.businessDescription = desc;
  }
  if (isSampleAudience(row.targetAudience)) patch.targetAudience = null;
  return Object.keys(patch).length ? patch : null;
}

export type VoiceKey = "direct" | "conversational" | "bold";
export type StyleKey = "educator" | "story" | "contrarian";

export const VOICE_LABELS: Record<VoiceKey, string> = {
  direct: "Direct and practical",
  conversational: "Conversational and clear",
  bold: "Bold and punchy",
};

export const STYLE_LABELS: Record<StyleKey, { title: string; blurb: string }> = {
  educator: { title: "Direct Educator", blurb: "Strong opening, short explanation, practical takeaway." },
  story: { title: "Storyteller", blurb: "Personal experience, tension, lesson." },
  contrarian: { title: "Contrarian Expert", blurb: "Challenges common advice in your space." },
};

/** "Easy meals" -> "easy meals"; keeps acronyms like "AI tools" or "SEO". */
function topicPhrase(topic: string): string {
  const t = topic.trim().replace(/[.!?]+$/, "");
  if (t.length > 1 && /^[A-Z][a-z]/.test(t)) return t[0].toLowerCase() + t.slice(1);
  return t;
}

/** Example hooks in each voice, written for the person's own topic (no AI call). */
export function voiceExamplesFor(topic: string | null | undefined): Record<VoiceKey, string> {
  const t = topicPhrase(topic || "") || "your topic";
  return {
    direct: `Stop guessing with ${t}. Do this one thing first.`,
    conversational: `Here's what I wish someone told me about ${t} when I started.`,
    bold: `Most advice about ${t} is wrong. Here's what actually works.`,
  };
}

const OUR_LINE_RE = /\s*Voice: [^.]*\. Reel style: [^.]*\.(?: Content pillars: [^.]*\.)?\s*$/;

/**
 * The description to save: the person's own text, with one line at the end
 * saying their voice and Reel style (and pillars, only for people who have no
 * onboarding pillars). Never adds sample text. Replaces our earlier line.
 */
export function composeWritingDescription(input: {
  existing: string | null | undefined;
  voice: VoiceKey;
  style: StyleKey;
  pillars?: readonly string[];
}): string {
  const base = (stripSamplePillars(input.existing) ?? "").replace(OUR_LINE_RE, "").trim();
  const pillars = (input.pillars ?? []).map(p => p.trim().replace(/[.,]/g, "")).filter(Boolean);
  const line = [
    `Voice: ${VOICE_LABELS[input.voice]}.`,
    `Reel style: ${STYLE_LABELS[input.style].title}.`,
    pillars.length ? `Content pillars: ${pillars.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const room = 1000 - line.length - 1;
  const kept = base.length > room ? base.slice(0, Math.max(0, room)).trim() : base;
  return kept ? `${kept}\n${line}` : line;
}

/** Reads back what composeWritingDescription saved, so the dialog opens on the person's choices. */
export function readWritingChoices(description: string | null | undefined): {
  voice: VoiceKey | null;
  style: StyleKey | null;
  pillars: string[];
  ownText: string;
} {
  const d = stripSamplePillars(description) ?? "";
  const m = d.match(/Voice: ([^.]*)\. Reel style: ([^.]*)\.(?: Content pillars: ([^.]*)\.)?\s*$/);
  const voice = m ? ((Object.keys(VOICE_LABELS) as VoiceKey[]).find(k => VOICE_LABELS[k] === m[1]) ?? null) : null;
  const style = m
    ? ((Object.keys(STYLE_LABELS) as StyleKey[]).find(k => STYLE_LABELS[k].title === m[2]) ?? null)
    : null;
  const pillars = m?.[3] ? m[3].split(",").map(s => s.trim()).filter(Boolean) : [];
  return { voice, style, pillars, ownText: d.replace(OUR_LINE_RE, "").trim() };
}

// ── v3 (Figma page 25, section 28): each setting saves on its own ──

export const MAX_PILLARS = 6;
export const PILLAR_MAX_LENGTH = 80;
export const AUDIENCE_MAX_LENGTH = 1000;
/** Onboarding v2 stores the audience as a short "who" (same limit as onboarding). */
export const ONBOARDING_AUDIENCE_MAX_LENGTH = 120;

export function isVoiceKey(v: unknown): v is VoiceKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(VOICE_LABELS, v);
}

export function isStyleKey(v: unknown): v is StyleKey {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(STYLE_LABELS, v);
}

/** Trims, drops empties and case-insensitive repeats, keeps at most MAX_PILLARS. */
export function normalizePillars(pillars: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of pillars) {
    const p = raw.replace(/\s+/g, " ").trim().slice(0, PILLAR_MAX_LENGTH);
    const key = p.toLowerCase();
    if (!p || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= MAX_PILLARS) break;
  }
  return out;
}

/** Which saved pillars to remove and which titles to add (matching ignores case). */
export function planPillarChanges(
  current: readonly { id: string; title: string }[],
  next: readonly string[]
): { removeIds: string[]; addTitles: string[] } {
  const wanted = new Set(next.map(t => t.trim().toLowerCase()));
  const have = new Set(current.map(c => c.title.trim().toLowerCase()));
  return {
    removeIds: current.filter(c => !wanted.has(c.title.trim().toLowerCase())).map(c => c.id),
    addTitles: next.filter(t => !have.has(t.trim().toLowerCase())),
  };
}

/**
 * The instruction every writer gets from the person's saved choices.
 * Remakes keep the viral video's structure, so they get the voice only.
 */
export function writingVoiceLine(
  prefs: { voice?: string | null; style?: string | null; pillars?: readonly string[] | null } | null | undefined,
  opts: { includeStyle?: boolean; includePillars?: boolean } = {}
): string | null {
  if (!prefs) return null;
  const parts: string[] = [];
  if (isVoiceKey(prefs.voice)) parts.push(`Write in a ${VOICE_LABELS[prefs.voice].toLowerCase()} voice.`);
  if (opts.includeStyle !== false && isStyleKey(prefs.style)) {
    const s = STYLE_LABELS[prefs.style];
    parts.push(`Reel style: ${s.title} (${s.blurb.replace(/\.$/, "")}).`);
  }
  const pillars = opts.includePillars ? normalizePillars(prefs.pillars ?? []) : [];
  if (pillars.length) parts.push(`Content pillars: ${pillars.join("; ")}.`);
  return parts.length ? `The creator chose: ${parts.join(" ")}` : null;
}

/** Adds the creator's choices to a brand description without repeating them. */
export function withWritingVoice(base: string | null | undefined, line: string | null): string | null {
  const b = (base ?? "").trim();
  if (!line) return b || null;
  if (b.includes(line)) return b;
  return b ? `${b}\n${line}` : line;
}

/** Cache key for AI-written examples: changes when niche, audience or pillars change. */
export function voiceExamplesKey(input: {
  niche: string | null;
  audience: string | null;
  pillars: readonly string[];
}): string {
  const raw = [input.niche ?? "", input.audience ?? "", ...normalizePillars(input.pillars)]
    .map(s => s.trim().toLowerCase())
    .join("|");
  let h = 5381;
  for (let i = 0; i < raw.length; i++) h = ((h * 33) ^ raw.charCodeAt(i)) >>> 0;
  return `v1:${h.toString(36)}:${raw.length}`;
}

/** Reads {"direct","conversational","bold"} from the model; null unless all three are usable. */
export function parseVoiceExamples(value: unknown): Record<VoiceKey, string> | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const out = {} as Record<VoiceKey, string>;
  for (const k of Object.keys(VOICE_LABELS) as VoiceKey[]) {
    const s = typeof v[k] === "string" ? (v[k] as string).replace(/\s+/g, " ").trim() : "";
    if (!s || s.length > 160) return null;
    out[k] = s.replace(/^["“]|["”]$/g, "");
  }
  return out;
}
