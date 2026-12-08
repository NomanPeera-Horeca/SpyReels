/**
 * Daily AI quality review and weekly owner email (QUALITY_REVIEW=on; off by default).
 *
 * Once a day (after 06:00 UTC) the queue worker reviews a sample of
 * yesterday's AI output against each creator's real account and saves a score
 * per item to PostHog:
 * - onboarding: do the goal, audience and pillars fit the account?
 * - feed: were the viral videos the creator saw (Home and Viral Videos) in their niche?
 * - script: are coach, idea and remake scripts usable for this creator?
 * - ideas: are Home's "ideas for your next video" specific and on-topic?
 *   (needs QUALITY_TRACKING=on on the web service, which records them)
 * Plus plain counts with no AI: research and remake successes and failures.
 *
 * Every item becomes a `quality_review_item` event (score 1-5, verdict, one-line
 * reason) and the day a `quality_review_daily` event. On Mondays the owner
 * (ALERT_EMAIL, else ADMIN_EMAIL) gets the last 7 days in one email.
 *
 * Cost: one Claude call per reviewed item, QUALITY_REVIEW_SAMPLE per category
 * (default 8, so about 32 calls a day). Never throws.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { invokeLLM, type InvokeParams, type InvokeResult } from "../_core/llm";
import { parseLlmJson } from "../utils/parseLlmJson";
import { capturePostHogEvent, posthogDistinctIdForUser } from "../analytics/posthogServer";
import { billingAlertEmail } from "../monitoring/alerts";
import { itemText } from "./qualityTracking";

export const QUALITY_CATEGORIES = ["onboarding", "feed", "script", "ideas"] as const;
export type QualityCategory = (typeof QUALITY_CATEGORIES)[number];
export const REVIEW_HOUR_UTC = 6;
const REVIEWER_DISTINCT_ID = "spyreels-quality-review";

export function qualityReviewOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.QUALITY_REVIEW ?? "").trim().toLowerCase() === "on";
}

export function reviewSampleSize(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.QUALITY_REVIEW_SAMPLE);
  return Number.isFinite(n) && n >= 1 ? Math.min(25, Math.floor(n)) : 8;
}

/** Yesterday in UTC. Pure; exported for tests. */
export function reviewWindow(now: Date): { day: string; start: string; end: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 24 * 60 * 60_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
  return { day: start.toISOString().slice(0, 10), start: fmt(start), end: fmt(end) };
}

/** Whether the weekly email goes out with this run: the reviewed day was a Sunday. Pure. */
export function isWeeklyEmailDay(day: string): boolean {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 0;
}

// ---------------------------------------------------------------- the judge

export type Verdict = { score: number; verdict: "good" | "ok" | "bad"; reason: string };

const CATEGORY_QUESTION: Record<QualityCategory, string> = {
  onboarding:
    "Our AI looked at this creator's account and suggested a goal, an audience and content pillars. Do they fit this account and business? Are they specific (not generic), realistic, and useful for planning videos? Penalise anything that contradicts the bio or niche, or could fit any creator.",
  feed:
    "Our app showed this creator these viral videos as inspiration for their own content. Are the videos in the creator's niche, or close enough that they could copy the format for their audience? Penalise videos off-niche or in the wrong language, and say how many of them are off.",
  script:
    "Our AI wrote this short-form video script for this creator. Could they film it today? Judge the hook (stops the scroll in the first 2 seconds), clarity, a concrete payoff, and fit with their niche and audience. Penalise generic advice, filler and claims they cannot back up.",
  ideas:
    "Our app suggested these as ideas for this creator's next video. Are they specific, on-topic for this creator, filmable and likely to interest their audience? Penalise vague topics, repeats and ideas outside the niche.",
};

/** The review prompt. Pure; exported for tests. */
export function buildJudgePrompt(category: QualityCategory, creator: string, item: string): { system: string; user: string } {
  return {
    system: [
      "You review the quality of an AI product for short-form video creators. Be strict and fair.",
      CATEGORY_QUESTION[category],
      'Answer only with JSON: {"score": 1-5, "verdict": "good"|"ok"|"bad", "reason": "one short sentence a CEO understands"}.',
      "5 = excellent, 4 = good, 3 = acceptable, 2 = weak, 1 = wrong. good = 4-5, ok = 3, bad = 1-2.",
    ].join("\n"),
    user: `CREATOR\n${creator}\n\nWHAT WE SHOWED\n${item}`,
  };
}

/** Read the judge's answer; null when unusable. Pure; exported for tests. */
export function readVerdict(raw: string): Verdict | null {
  const v = parseLlmJson<Record<string, unknown> | null>(raw, null);
  if (!v) return null;
  const score = Math.round(Number(v.score));
  if (!Number.isFinite(score) || score < 1 || score > 5) return null;
  const verdict = score >= 4 ? "good" : score === 3 ? "ok" : "bad";
  const reason = String(v.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  return { score, verdict, reason: reason || "(no reason given)" };
}

type Invoker = (params: InvokeParams) => Promise<InvokeResult>;

function messageText(res: InvokeResult): string {
  const c = res.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map(x => ("text" in x && typeof x.text === "string" ? x.text : "")).join("");
  return "";
}

async function judge(invoke: Invoker, category: QualityCategory, creator: string, item: string): Promise<Verdict | null> {
  const { system, user } = buildJudgePrompt(category, creator, item);
  try {
    const res = await invoke({
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      maxTokens: 300,
      temperature: 0,
      operation: "quality_review",
    });
    return readVerdict(messageText(res));
  } catch (err) {
    console.warn("[quality] judge_failed", { category, error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

// ---------------------------------------------------------------- data

type Row = Record<string, unknown>;
type Exec = (query: ReturnType<typeof sql>) => Promise<Row[]>;

const clip = (v: unknown, max = 1500) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

async function profileSummary(exec: Exec, profileId: string): Promise<string> {
  const [p] = await exec(sql`
    SELECT platform, normalizedHandle, displayName, bio, followerCount FROM social_profiles WHERE id = ${profileId} LIMIT 1
  `);
  const items = await exec(sql`
    SELECT kind, CAST(payload AS CHAR) AS payload FROM personalization_items
    WHERE socialProfileId = ${profileId} AND status IN ('suggested', 'confirmed')
      AND kind IN ('niche', 'brand_description', 'goal', 'audience', 'pillar')
    ORDER BY kind, sortOrder
  `);
  const lines: string[] = [];
  if (p) {
    lines.push(`Account: ${p.platform ?? "no platform"} @${p.normalizedHandle ?? "none"} (${clip(p.displayName, 80)}), ${p.followerCount ?? "?"} followers`);
    if (p.bio) lines.push(`Bio: ${clip(p.bio, 300)}`);
  }
  for (const r of items) {
    let payload: unknown = {};
    try {
      payload = JSON.parse(String(r.payload ?? "{}"));
    } catch {
      /* keep empty */
    }
    lines.push(`${String(r.kind)}: ${itemText(String(r.kind), payload)}`);
  }
  return lines.join("\n") || "(no account details)";
}

async function activeProfileId(exec: Exec, userId: number): Promise<string | null> {
  const [r] = await exec(sql`
    SELECT socialProfileId FROM workspace_member_active_profiles WHERE userId = ${userId} LIMIT 1
  `);
  return r?.socialProfileId ? String(r.socialProfileId) : null;
}

async function creatorFor(exec: Exec, userId: number): Promise<string> {
  const pid = await activeProfileId(exec, userId);
  return pid ? profileSummary(exec, pid) : "(creator has no profile yet)";
}

export type ReviewTask = { category: QualityCategory; userId: number | null; ref: string; creator: string; item: string };

async function onboardingTasks(exec: Exec, w: { start: string; end: string }, n: number): Promise<ReviewTask[]> {
  const rows = await exec(sql`
    SELECT pp.socialProfileId AS profileId, sp.createdByUserId AS userId
    FROM personalization_progress pp JOIN social_profiles sp ON sp.id = pp.socialProfileId
    WHERE pp.completedAt >= ${w.start} AND pp.completedAt < ${w.end}
    ORDER BY RAND() LIMIT ${sql.raw(String(Math.floor(n)))}
  `);
  const out: ReviewTask[] = [];
  for (const r of rows) {
    const summary = await profileSummary(exec, String(r.profileId));
    const [account, ...shown] = summary.split("\n");
    out.push({
      category: "onboarding",
      userId: r.userId == null ? null : Number(r.userId),
      ref: `profile:${r.profileId}`,
      creator: shown.filter(l => /^(Bio|niche|brand_description):/.test(l)).concat(account).join("\n"),
      item: shown.filter(l => /^(goal|audience|pillar):/.test(l)).join("\n") || "(nothing kept)",
    });
  }
  return out;
}

async function feedTasks(exec: Exec, w: { start: string; end: string }, n: number): Promise<ReviewTask[]> {
  const users = await exec(sql`
    SELECT userId FROM viral_post_feedback
    WHERE feedbackType = 'post_impression' AND createdAt >= ${w.start} AND createdAt < ${w.end}
    GROUP BY userId ORDER BY RAND() LIMIT ${sql.raw(String(Math.floor(n)))}
  `);
  const out: ReviewTask[] = [];
  for (const u of users) {
    const userId = Number(u.userId);
    const videos = await exec(sql`
      SELECT c.id, c.platform, c.creatorHandle, c.caption, c.views FROM viral_post_feedback f
      JOIN viral_post_candidates c ON c.id = f.candidateId
      WHERE f.userId = ${userId} AND f.feedbackType = 'post_impression' AND f.createdAt >= ${w.start} AND f.createdAt < ${w.end}
      GROUP BY c.id, c.platform, c.creatorHandle, c.caption, c.views ORDER BY MIN(f.createdAt) LIMIT 8
    `);
    if (videos.length === 0) continue;
    out.push({
      category: "feed",
      userId,
      ref: `videos:${videos.map(v => v.id).join(",")}`,
      creator: await creatorFor(exec, userId),
      item: videos
        .map((v, i) => `${i + 1}. ${v.platform} @${v.creatorHandle ?? "?"}, ${v.views ?? "?"} views: ${clip(v.caption, 200)}`)
        .join("\n"),
    });
  }
  return out;
}

async function scriptTasks(exec: Exec, w: { start: string; end: string }, n: number): Promise<ReviewTask[]> {
  const each = Math.max(1, Math.ceil(n / 3));
  const coach = await exec(sql`
    SELECT id, userId, title, hook, body, callToAction FROM coach_scripts
    WHERE createdAt >= ${w.start} AND createdAt < ${w.end} ORDER BY RAND() LIMIT ${sql.raw(String(Math.floor(each)))}
  `);
  const ideas = await exec(sql`
    SELECT id, userId, idea, generatedTitle, generatedScript FROM script_ideas
    WHERE status = 'completed' AND createdAt >= ${w.start} AND createdAt < ${w.end} ORDER BY RAND() LIMIT ${sql.raw(String(Math.floor(each)))}
  `);
  const remakes = await exec(sql`
    SELECT id, userId, topic, generatedScript FROM recreated_scripts
    WHERE status = 'completed' AND createdAt >= ${w.start} AND createdAt < ${w.end} ORDER BY RAND() LIMIT ${sql.raw(String(Math.floor(each)))}
  `);
  const out: ReviewTask[] = [];
  for (const r of coach)
    out.push({ category: "script", userId: Number(r.userId), ref: `coach_script:${r.id}`, creator: "", item: `Type: coach script\nTitle: ${clip(r.title, 200)}\nHook: ${clip(r.hook, 400)}\nBody: ${clip(r.body)}\nCTA: ${clip(r.callToAction, 200)}` });
  for (const r of ideas)
    out.push({ category: "script", userId: Number(r.userId), ref: `idea_script:${r.id}`, creator: "", item: `Type: script from the creator's idea\nIdea: ${clip(r.idea, 300)}\nTitle: ${clip(r.generatedTitle, 200)}\nScript: ${clip(r.generatedScript)}` });
  for (const r of remakes)
    out.push({ category: "script", userId: Number(r.userId), ref: `remake:${r.id}`, creator: "", item: `Type: remake of a viral video\nTopic: ${clip(r.topic, 300)}\nScript: ${clip(r.generatedScript)}` });
  for (const t of out) if (t.userId != null) t.creator = await creatorFor(exec, t.userId);
  return out.slice(0, n);
}

/** HogQL against our PostHog project (POSTHOG_API_KEY + POSTHOG_PROJECT_ID); null when not set up or failing. */
export async function hogql(query: string, env: Record<string, string | undefined> = process.env): Promise<unknown[][] | null> {
  const key = env.POSTHOG_API_KEY?.trim();
  const project = env.POSTHOG_PROJECT_ID?.trim();
  if (!key || !project) return null;
  const base = (env.POSTHOG_HOST?.trim() || env.VITE_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com")
    .replace(/\/$/, "")
    .replace(".i.posthog.com", ".posthog.com");
  try {
    const res = await fetch(`${base}/api/projects/${project}/query/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query } }),
    });
    if (!res.ok) {
      console.warn("[quality] hogql_http", { status: res.status });
      return null;
    }
    const data = (await res.json()) as { results?: unknown[][] };
    return data.results ?? [];
  } catch (err) {
    console.warn("[quality] hogql_failed", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

const hogDate = (s: string) => s.replace(/[^0-9: -]/g, "");

async function ideaTasks(exec: Exec, w: { start: string; end: string }, n: number): Promise<ReviewTask[]> {
  const rows = await hogql(
    `SELECT distinct_id, toString(properties.profile_id), toString(properties.ideas) FROM events
     WHERE event = 'home_ideas_shown' AND timestamp >= toDateTime('${hogDate(w.start)}') AND timestamp < toDateTime('${hogDate(w.end)}')
     ORDER BY rand() LIMIT ${Math.floor(n)}`
  );
  const out: ReviewTask[] = [];
  for (const [distinctId, profileId, ideasJson] of rows ?? []) {
    let ideas: Array<{ text?: string; pillar?: string | null }> = [];
    try {
      ideas = JSON.parse(String(ideasJson ?? "[]"));
    } catch {
      continue;
    }
    if (!ideas.length) continue;
    const pid = String(profileId ?? "");
    const userId = Number(distinctId);
    out.push({
      category: "ideas",
      userId: Number.isFinite(userId) ? userId : null,
      ref: `profile:${pid}`,
      creator: pid ? await profileSummary(exec, pid) : "(unknown)",
      item: ideas.map((i, k) => `${k + 1}. ${clip(i.text, 160)}${i.pillar ? ` (pillar: ${clip(i.pillar, 80)})` : ""}`).join("\n"),
    });
  }
  return out;
}

/** Creator research lives in one table per platform. */
const RESEARCH_TABLES = [
  { platform: "instagram", table: sql.raw("scrape_jobs") },
  { platform: "tiktok", table: sql.raw("tiktok_scrape_jobs") },
  { platform: "youtube", table: sql.raw("youtube_scrape_jobs") },
] as const;

/** Background pre-research of Home creators (server/research/prefetch.ts). */
const SYSTEM_WORKSPACE = "spyreels-system-prefetch";

async function dayCounts(exec: Exec, w: { start: string; end: string }): Promise<Record<string, number | string>> {
  const count = async (q: ReturnType<typeof sql>) => Number((await exec(q))[0]?.n ?? 0);
  const out: Record<string, number | string> = {
    onboardings_completed: await count(sql`SELECT COUNT(*) AS n FROM personalization_progress WHERE completedAt >= ${w.start} AND completedAt < ${w.end}`),
    research_completed: 0,
    research_failed: 0,
    research_stuck: 0,
    prefetch_failed: 0,
  };
  const failedCreators: string[] = [];
  for (const { platform, table } of RESEARCH_TABLES) {
    // People's own research (Instagram, TikTok and YouTube), not the background pre-research.
    const rows = await exec(
      sql`SELECT
            SUM(status = 'completed' AND workspaceId <> ${SYSTEM_WORKSPACE}) AS done,
            SUM(status = 'failed' AND workspaceId <> ${SYSTEM_WORKSPACE}) AS failed,
            SUM(status IN ('pending', 'running') AND workspaceId <> ${SYSTEM_WORKSPACE}) AS stuck,
            SUM(status = 'failed' AND workspaceId = ${SYSTEM_WORKSPACE}) AS prefetchFailed
          FROM ${table} WHERE createdAt >= ${w.start} AND createdAt < ${w.end}`
    );
    const r = rows[0] ?? {};
    const done = Number(r.done ?? 0);
    const failed = Number(r.failed ?? 0);
    const stuck = Number(r.stuck ?? 0);
    out[`research_${platform}_completed`] = done;
    out[`research_${platform}_failed`] = failed;
    out.research_completed = Number(out.research_completed) + done;
    out.research_failed = Number(out.research_failed) + failed;
    out.research_stuck = Number(out.research_stuck) + stuck;
    out.prefetch_failed = Number(out.prefetch_failed) + Number(r.prefetchFailed ?? 0);
    if (failed > 0) {
      const list = await exec(
        sql`SELECT handle, errorMessage FROM ${table}
            WHERE status = 'failed' AND workspaceId <> ${SYSTEM_WORKSPACE} AND createdAt >= ${w.start} AND createdAt < ${w.end}
            ORDER BY createdAt LIMIT 10`
      );
      for (const f of list) {
        failedCreators.push(`${platform} @${String(f.handle ?? "").replace(/^@/, "")}: ${clip(String(f.errorMessage ?? "unknown error"), 100)}`);
      }
    }
  }
  // Names, so a failure never hides behind a number.
  if (failedCreators.length) out.research_failed_creators = failedCreators.join(" | ");
  const more = [
    ["remakes_completed", sql`SELECT COUNT(*) AS n FROM recreated_scripts WHERE status = 'completed' AND createdAt >= ${w.start} AND createdAt < ${w.end}`],
    ["remakes_failed", sql`SELECT COUNT(*) AS n FROM recreated_scripts WHERE status = 'failed' AND createdAt >= ${w.start} AND createdAt < ${w.end}`],
    ["idea_scripts_completed", sql`SELECT COUNT(*) AS n FROM script_ideas WHERE status = 'completed' AND createdAt >= ${w.start} AND createdAt < ${w.end}`],
    ["idea_scripts_failed", sql`SELECT COUNT(*) AS n FROM script_ideas WHERE status = 'failed' AND createdAt >= ${w.start} AND createdAt < ${w.end}`],
  ] as const;
  for (const [k, q] of more) out[k] = await count(q);
  return out;
}

// ---------------------------------------------------------------- run

let lastRunDay: string | null = null;
let running = false;

export function resetDailyReviewForTests(): void {
  lastRunDay = null;
  running = false;
}

/** Already reviewed this day (PostHog has its summary)? */
async function alreadyReviewed(day: string): Promise<boolean | null> {
  const rows = await hogql(
    `SELECT count() FROM events WHERE event = 'quality_review_daily' AND timestamp > now() - INTERVAL 3 DAY AND properties.review_date = '${day.replace(/[^0-9-]/g, "")}'`
  );
  if (rows == null) return null;
  return Number(rows[0]?.[0] ?? 0) > 0;
}

/**
 * Called every hour by the queue worker. Reviews yesterday once, after
 * REVIEW_HOUR_UTC, then (Mondays) emails the week. Never throws.
 */
export async function maybeRunDailyQualityReview(now = new Date(), deps: { invoke?: Invoker } = {}): Promise<"off" | "waiting" | "done" | "ran" | "skipped"> {
  if (!qualityReviewOn()) return "off";
  if (now.getUTCHours() < REVIEW_HOUR_UTC) return "waiting";
  const w = reviewWindow(now);
  if (lastRunDay === w.day || running) return "done";
  running = true;
  try {
    const seen = await alreadyReviewed(w.day);
    if (seen == null) {
      // Without the PostHog query key we cannot avoid repeats or build the email.
      console.warn("[quality] review_skipped_no_posthog_query_key");
      lastRunDay = w.day;
      return "skipped";
    }
    if (seen) {
      lastRunDay = w.day;
      return "done";
    }
    await runDailyQualityReview(w, deps.invoke ?? invokeLLM);
    lastRunDay = w.day;
    if (isWeeklyEmailDay(w.day)) await sendWeeklyQualityEmail(w.day);
    return "ran";
  } catch (err) {
    console.error("[quality] review_failed", { error: err instanceof Error ? err.message : String(err) });
    return "skipped";
  } finally {
    running = false;
  }
}

export async function runDailyQualityReview(w: { day: string; start: string; end: string }, invoke: Invoker): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const exec: Exec = async q => {
    const [rows] = (await db.execute(q)) as unknown as [Row[]];
    return rows ?? [];
  };
  const n = reviewSampleSize();
  const safe = async (name: string, load: () => Promise<ReviewTask[]>) => {
    try {
      return await load();
    } catch (err) {
      console.warn("[quality] load_failed", { category: name, error: err instanceof Error ? err.message : String(err) });
      return [];
    }
  };
  const tasks = [
    ...(await safe("onboarding", () => onboardingTasks(exec, w, n))),
    ...(await safe("feed", () => feedTasks(exec, w, n))),
    ...(await safe("script", () => scriptTasks(exec, w, n))),
    ...(await safe("ideas", () => ideaTasks(exec, w, n))),
  ];
  const scores: Record<string, number[]> = {};
  for (const t of tasks) {
    const v = await judge(invoke, t.category, t.creator, t.item);
    if (!v) continue;
    (scores[t.category] ??= []).push(v.score);
    await capturePostHogEvent({
      distinctId: t.userId != null ? posthogDistinctIdForUser(t.userId) : REVIEWER_DISTINCT_ID,
      event: "quality_review_item",
      properties: { review_date: w.day, category: t.category, ref: t.ref, score: v.score, verdict: v.verdict, reason: v.reason },
    });
  }
  let counts: Record<string, number | string> = {};
  try {
    counts = await dayCounts(exec, w);
  } catch (err) {
    console.warn("[quality] counts_failed", { error: err instanceof Error ? err.message : String(err) });
  }
  const summary: Record<string, unknown> = { review_date: w.day, ...counts };
  for (const c of QUALITY_CATEGORIES) {
    const list = scores[c] ?? [];
    summary[`${c}_reviewed`] = list.length;
    summary[`${c}_avg_score`] = list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null;
    summary[`${c}_bad`] = list.filter(s => s <= 2).length;
  }
  await capturePostHogEvent({ distinctId: REVIEWER_DISTINCT_ID, event: "quality_review_daily", properties: summary });
  console.info("[quality] review_done", summary);
}

// ---------------------------------------------------------------- weekly email

const CATEGORY_LABEL: Record<QualityCategory, string> = {
  onboarding: "Onboarding (goal, audience, pillars)",
  feed: "Viral videos shown (Home and Viral Videos)",
  script: "Scripts (coach, ideas, remakes)",
  ideas: "Ideas for the next video",
};

export type WeeklyData = {
  categories: Array<{ category: string; reviewed: number; avg: number | null; bad: number; worst: Array<{ score: number; reason: string; ref: string }> }>;
  counts: Record<string, number>;
  /** "tiktok @handle: error" lines from the week's daily reviews. */
  failedCreators?: string[];
  onboarded: number | null;
  activated: number | null;
};

/** The weekly email text. Pure; exported for tests. */
export function weeklyEmailLines(endDay: string, d: WeeklyData): string[] {
  const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "n/a");
  const lines: string[] = [`Week ending ${endDay}. Scores are 1 (wrong) to 5 (excellent), from an AI review of a daily sample.`];
  if (d.onboarded != null && d.activated != null) {
    lines.push(
      `Onboarding success: of ${d.onboarded} people who finished onboarding 8 to 14 days ago, ${d.activated} (${pct(d.activated, d.onboarded)}) went on to research a creator or make a script within 7 days.`
    );
  }
  for (const c of d.categories) {
    const label = CATEGORY_LABEL[c.category as QualityCategory] ?? c.category;
    if (c.reviewed === 0) {
      lines.push(`${label}: nothing reviewed this week.`);
      continue;
    }
    lines.push(`${label}: average ${c.avg?.toFixed(1) ?? "n/a"} over ${c.reviewed} reviewed, ${c.bad} poor (${pct(c.bad, c.reviewed)}).`);
    for (const w of c.worst) lines.push(`  • ${w.score}/5: ${w.reason} [${w.ref}]`);
  }
  const k = d.counts;
  const research = (k.research_completed ?? 0) + (k.research_failed ?? 0);
  const remakes = (k.remakes_completed ?? 0) + (k.remakes_failed ?? 0);
  const ideaScripts = (k.idea_scripts_completed ?? 0) + (k.idea_scripts_failed ?? 0);
  lines.push(
    `Creator research: ${k.research_completed ?? 0} of ${research} finished (${pct(k.research_completed ?? 0, research)}); ${k.research_stuck ?? 0} never finished.`,
    ...(d.failedCreators?.length
      ? [`Failed research (${d.failedCreators.length}):`, ...d.failedCreators.slice(0, 15).map(f => `  • ${f}`)]
      : []),
    `Remakes: ${k.remakes_completed ?? 0} of ${remakes} worked (${pct(k.remakes_completed ?? 0, remakes)}).`,
    `Scripts from ideas: ${k.idea_scripts_completed ?? 0} of ${ideaScripts} worked (${pct(k.idea_scripts_completed ?? 0, ideaScripts)}).`,
    "Every reviewed item is in PostHog as the event quality_review_item (filter by category and score)."
  );
  return lines;
}

const ACTIVATION_EVENTS = [
  "research_started",
  "remake_script_completed",
  "ai_coach_script_generated",
  "home_v2_create_script",
  "home_v2_video_create_script",
];

async function loadWeeklyData(): Promise<WeeklyData | null> {
  const cats = await hogql(
    `SELECT toString(properties.category), count(), round(avg(toFloat(properties.score)), 1), countIf(toFloat(properties.score) <= 2)
     FROM events WHERE event = 'quality_review_item' AND timestamp > now() - INTERVAL 7 DAY GROUP BY 1`
  );
  if (cats == null) return null;
  const worst = await hogql(
    `SELECT toString(properties.category), toFloat(properties.score), toString(properties.reason), toString(properties.ref)
     FROM events WHERE event = 'quality_review_item' AND timestamp > now() - INTERVAL 7 DAY AND toFloat(properties.score) <= 2
     ORDER BY toFloat(properties.score) ASC, timestamp DESC LIMIT 40`
  );
  const daily = await hogql(
    `SELECT sum(toFloat(properties.research_completed)), sum(toFloat(properties.research_failed)), sum(toFloat(properties.research_stuck)),
            sum(toFloat(properties.remakes_completed)), sum(toFloat(properties.remakes_failed)),
            sum(toFloat(properties.idea_scripts_completed)), sum(toFloat(properties.idea_scripts_failed))
     FROM events WHERE event = 'quality_review_daily' AND timestamp > now() - INTERVAL 7 DAY`
  );
  const failedRows = await hogql(
    `SELECT toString(properties.research_failed_creators)
     FROM events WHERE event = 'quality_review_daily' AND timestamp > now() - INTERVAL 7 DAY
       AND properties.research_failed_creators IS NOT NULL ORDER BY timestamp`
  );
  const act = await hogql(
    `SELECT count(), sum(acted) FROM (
       SELECT o.pid AS pid, if(countIf(e.ts > o.t AND e.ts < o.t + INTERVAL 7 DAY) > 0, 1, 0) AS acted
       FROM (SELECT person_id AS pid, min(timestamp) AS t FROM events
             WHERE event = 'onboarding_v2_completed' AND timestamp >= now() - INTERVAL 14 DAY AND timestamp < now() - INTERVAL 7 DAY
             GROUP BY person_id) AS o
       LEFT JOIN (SELECT person_id AS pid, timestamp AS ts FROM events
                  WHERE event IN (${ACTIVATION_EVENTS.map(e => `'${e}'`).join(", ")}) AND timestamp >= now() - INTERVAL 14 DAY) AS e
       ON e.pid = o.pid
       GROUP BY o.pid, o.t)`
  );
  const byCat = new Map((cats ?? []).map(r => [String(r[0]), r]));
  const d = (daily?.[0] ?? []).map(x => Number(x ?? 0));
  return {
    categories: QUALITY_CATEGORIES.map(c => {
      const r = byCat.get(c);
      return {
        category: c,
        reviewed: Number(r?.[1] ?? 0),
        avg: r?.[2] == null ? null : Number(r[2]),
        bad: Number(r?.[3] ?? 0),
        worst: (worst ?? [])
          .filter(x => String(x[0]) === c)
          .slice(0, 3)
          .map(x => ({ score: Number(x[1]), reason: String(x[2] ?? ""), ref: String(x[3] ?? "") })),
      };
    }),
    counts: {
      research_completed: d[0] ?? 0,
      research_failed: d[1] ?? 0,
      research_stuck: d[2] ?? 0,
      remakes_completed: d[3] ?? 0,
      remakes_failed: d[4] ?? 0,
      idea_scripts_completed: d[5] ?? 0,
      idea_scripts_failed: d[6] ?? 0,
    },
    failedCreators: (failedRows ?? []).flatMap(r => String(r[0] ?? "").split(" | ")).filter(Boolean),
    onboarded: act?.[0]?.[0] == null ? null : Number(act[0][0]),
    activated: act?.[0]?.[1] == null ? null : Number(act[0][1]),
  };
}

export async function sendWeeklyQualityEmail(endDay: string): Promise<void> {
  const to = billingAlertEmail();
  if (!to) return;
  const data = await loadWeeklyData();
  if (!data) return;
  const { sendOwnerReportEmail } = await import("../utils/email");
  await sendOwnerReportEmail(to, `SpyReels: weekly quality review (week ending ${endDay})`, weeklyEmailLines(endDay, data));
  console.info("[quality] weekly_email_sent", { endDay });
}
