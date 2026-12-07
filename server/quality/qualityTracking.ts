/**
 * Quality tracking (QUALITY_TRACKING=on; off by default).
 *
 * Sends to PostHog what the AI actually showed, so we can check later
 * whether it was right:
 * - onboarding_profile_snapshot: when a creator finishes onboarding, the
 *   account, and the goal, audience, pillars and niche the AI suggested next
 *   to what the creator kept, with what they changed.
 * - home_ideas_shown: the "ideas for your next video" Home showed a creator,
 *   at most once per creator per day.
 *
 * Fire-and-forget: never throws and never slows the request.
 * The daily quality review (dailyReview.ts) reads these back. The onboarding
 * snapshot is loaded in server/personalization/onboarding/qualitySnapshot.ts.
 */
import { capturePostHogEvent, posthogDistinctIdForUser } from "../analytics/posthogServer";

export function qualityTrackingOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.QUALITY_TRACKING ?? "").trim().toLowerCase() === "on";
}

const MAX_TEXT = 300;
const MAX_LIST = 8;

function clip(text: unknown, max = MAX_TEXT): string {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

type ItemRow = { kind: string; source: string; status: string; payload: unknown };

/** One line of readable text for an item. Pure; exported for tests. */
export function itemText(kind: string, payload: unknown): string {
  const p = (payload ?? {}) as Record<string, unknown>;
  switch (kind) {
    case "goal":
    case "brand_description":
      return clip(p.text);
    case "audience":
      return clip([p.who, p.outcome ? `to ${p.outcome}` : "", p.problem ? `(problem: ${p.problem})` : ""].filter(Boolean).join(" "));
    case "pillar":
      return clip(p.description ? `${p.title}: ${p.description}` : p.title);
    case "niche":
      return clip(p.categoryLabel ? `${p.label} (${p.categoryLabel})` : p.label);
    default:
      return clip(p.label ?? p.text ?? "");
  }
}

const LIVE = new Set(["suggested", "confirmed"]);
const SNAPSHOT_KINDS = ["goal", "audience", "pillar", "niche", "brand_description"] as const;

function uniq(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    const k = s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out.slice(0, MAX_LIST);
}

/**
 * PostHog properties for one finished onboarding. Pure; exported for tests.
 * ai_<kind>: what the AI suggested (any status); final_<kind>: what is live now;
 * changed_<kind>: the creator typed, edited or removed something the AI said.
 */
export function buildOnboardingSnapshot(input: {
  profile: {
    id: string;
    platform: string | null;
    normalizedHandle: string | null;
    displayName: string | null;
    bio: string | null;
    followerCount: number | null;
    postCount: number | null;
    status: string;
  };
  steps: { goal: string; audience: string; pillars: string } | null;
  items: ItemRow[];
}): Record<string, unknown> {
  const { profile, steps, items } = input;
  const props: Record<string, unknown> = {
    profile_id: profile.id,
    platform: profile.platform ?? "none",
    handle: profile.normalizedHandle ?? null,
    display_name: clip(profile.displayName, 120) || null,
    bio: clip(profile.bio) || null,
    followers: profile.followerCount ?? null,
    posts: profile.postCount ?? null,
    profile_status: profile.status,
    goal_step: steps?.goal ?? "unknown",
    audience_step: steps?.audience ?? "unknown",
    pillars_step: steps?.pillars ?? "unknown",
  };
  let anyChange = false;
  for (const kind of SNAPSHOT_KINDS) {
    const ofKind = items.filter(i => i.kind === kind);
    const ai = ofKind.filter(i => i.source === "ai_suggested");
    const live = ofKind.filter(i => LIVE.has(i.status));
    const changed =
      live.some(i => i.source !== "ai_suggested") || ai.some(i => i.status === "dismissed" || i.status === "superseded");
    anyChange ||= changed;
    props[`ai_${kind}`] = uniq(ai.map(i => itemText(kind, i.payload)));
    props[`final_${kind}`] = uniq(live.map(i => itemText(kind, i.payload)));
    props[`changed_${kind}`] = changed;
  }
  props.changed_anything = anyChange;
  return props;
}

const ideasSentToday = new Map<string, string>();

/** True the first time per user, profile and UTC day (keeps PostHog quiet on every Home load). Exported for tests. */
export function firstIdeasShowToday(userId: number, profileId: string, now = new Date()): boolean {
  const key = `${userId}:${profileId}`;
  const day = now.toISOString().slice(0, 10);
  if (ideasSentToday.get(key) === day) return false;
  if (ideasSentToday.size > 5_000) ideasSentToday.clear();
  ideasSentToday.set(key, day);
  return true;
}

export function resetQualityTrackingForTests(): void {
  ideasSentToday.clear();
}

/** Send home_ideas_shown once per creator per day. Never throws. */
export function noteHomeIdeasShown(args: {
  userId: number;
  profileId: string | null;
  ideas: Array<{ text: string; pillar?: string | null; demand?: number | null }>;
  source: string;
}): void {
  if (!qualityTrackingOn() || !args.profileId || args.ideas.length === 0) return;
  if (!firstIdeasShowToday(args.userId, args.profileId)) return;
  void capturePostHogEvent({
    distinctId: posthogDistinctIdForUser(args.userId),
    event: "home_ideas_shown",
    properties: {
      profile_id: args.profileId,
      source: args.source,
      ideas: args.ideas.slice(0, MAX_LIST).map(i => ({
        text: clip(i.text, 160),
        pillar: i.pillar ? clip(i.pillar, 80) : null,
        demand: typeof i.demand === "number" ? i.demand : null,
      })),
    },
  });
}
