/**
 * Creators whose account is gone (deleted, banned or renamed).
 *
 * Home shows the creators of viral videos we saved earlier. Some of those
 * accounts no longer exist, so "Add to Radar" on them can only fail. The
 * background pre-research (prefetch.ts) and people's own research already
 * find this out: their latest research job failed with "account doesn't
 * exist" / "not found". This reads those results so Home can leave such
 * creators (and their videos) out.
 *
 * Switch: HOME_HIDE_DEAD_CREATORS=on (default off). Read only; never scrapes.
 * A later successful research of the same handle brings it back.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db";

export type DeadCheckPlatform = "instagram" | "tiktok" | "youtube";

export function hideDeadCreatorsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.HOME_HIDE_DEAD_CREATORS ?? "").trim().toLowerCase() === "on";
}

/**
 * RESEARCH_ACCOUNT_GONE_CARD=on (default off): a research that failed because
 * the account is gone sends the person back to Creator Research with a clear
 * card (Figma page 24) instead of the raw error.
 */
export function accountGoneCardOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.RESEARCH_ACCOUNT_GONE_CARD ?? "").trim().toLowerCase() === "on";
}

/** For progress endpoints: true only when the switch is on and this failed job's account is gone. */
export function jobAccountGone(job: { status: string | null; errorMessage: string | null }): boolean {
  return accountGoneCardOn() && job.status === "failed" && isAccountGoneFailure(job.errorMessage);
}

/** Only research from the last 30 days counts. */
const LOOKBACK_DAYS = 30;
const CACHE_MS = 10 * 60 * 1000;

const TABLES: Record<DeadCheckPlatform, ReturnType<typeof sql.raw>> = {
  instagram: sql.raw("scrape_jobs"),
  tiktok: sql.raw("tiktok_scrape_jobs"),
  youtube: sql.raw("youtube_scrape_jobs"),
};

export function normalizeCreatorHandle(handle: string | null | undefined): string {
  return String(handle ?? "").trim().replace(/^@+/, "").toLowerCase();
}

export function creatorKey(platform: string, handle: string | null | undefined): string {
  return `${platform}:${normalizeCreatorHandle(handle)}`;
}

/** True when a failed research says the account itself is gone (not private, not a rate limit). */
export function isAccountGoneFailure(errorMessage: string | null | undefined, failureReason?: string | null): boolean {
  if (failureReason === "handle_not_found") return true;
  const m = String(errorMessage ?? "").toLowerCase();
  if (!m) return false;
  if (/private|rate.?limit|429|temporar|timeout|timed out|credits?/.test(m)) return false;
  return /doesn['’]t exist|does not exist|not found|no such (user|channel)|account (was )?(deleted|banned|removed)/.test(m);
}

type Row = Record<string, unknown>;
export type DeadExec = (query: ReturnType<typeof sql>) => Promise<Row[]>;

/** Pure: given research rows newest first, the handles whose latest finished job says "gone". */
export function deadHandlesFromRows(rows: Row[]): Set<string> {
  const seen = new Set<string>();
  const dead = new Set<string>();
  for (const r of rows) {
    const h = normalizeCreatorHandle(String(r.h ?? ""));
    if (!h || seen.has(h)) continue;
    seen.add(h);
    if (String(r.status) === "failed" && isAccountGoneFailure(r.errorMessage as string | null, (r.failureReason as string | null) ?? null)) {
      dead.add(h);
    }
  }
  return dead;
}

const cache = new Map<string, { dead: boolean; at: number }>();

export function resetDeadCreatorCacheForTests(): void {
  cache.clear();
}

async function defaultExec(): Promise<DeadExec | null> {
  const db = await getDb();
  if (!db) return null;
  return async q => {
    const res = (await db.execute(q)) as unknown;
    const rows = Array.isArray(res) ? (res[0] as unknown) : res;
    return Array.isArray(rows) ? (rows as Row[]) : [];
  };
}

/**
 * Keys ("platform:handle") of the given creators whose account is gone.
 * Never throws: on any error nothing is hidden.
 */
export async function loadDeadCreatorKeys(
  creators: Array<{ platform: string; handle: string | null | undefined }>,
  opts: { exec?: DeadExec | null; now?: number } = {}
): Promise<Set<string>> {
  const now = opts.now ?? Date.now();
  const out = new Set<string>();
  const todo = new Map<DeadCheckPlatform, Set<string>>();
  for (const c of creators) {
    const platform = c.platform as DeadCheckPlatform;
    const h = normalizeCreatorHandle(c.handle);
    if (!h || !(platform in TABLES)) continue;
    const key = `${platform}:${h}`;
    const hit = cache.get(key);
    if (hit && now - hit.at < CACHE_MS) {
      if (hit.dead) out.add(key);
      continue;
    }
    if (!todo.has(platform)) todo.set(platform, new Set());
    todo.get(platform)!.add(h);
  }
  if (todo.size === 0) return out;
  try {
    const exec = opts.exec === undefined ? await defaultExec() : opts.exec;
    if (!exec) return out;
    for (const [platform, handles] of Array.from(todo.entries())) {
      const list = Array.from(handles).slice(0, 200);
      const reason = platform === "instagram" ? sql.raw("failureReason") : sql.raw("NULL");
      const rows = await exec(
        sql`SELECT LOWER(TRIM(LEADING '@' FROM handle)) AS h, status, errorMessage, ${reason} AS failureReason
            FROM ${TABLES[platform]}
            WHERE LOWER(TRIM(LEADING '@' FROM handle)) IN (${sql.join(list.map(h => sql`${h}`), sql`, `)})
              AND status IN ('completed', 'failed')
              AND createdAt > (NOW() - INTERVAL ${LOOKBACK_DAYS} DAY)
            ORDER BY createdAt DESC, id DESC`
      );
      const dead = deadHandlesFromRows(rows);
      for (const h of list) {
        const key = `${platform}:${h}`;
        const isDead = dead.has(h);
        cache.set(key, { dead: isDead, at: now });
        if (isDead) out.add(key);
      }
    }
    if (out.size > 0) console.info("[home] dead_creators_hidden", { count: out.size, creators: Array.from(out).slice(0, 10) });
  } catch (err) {
    console.warn("[home] dead_creators_check_failed", { error: err instanceof Error ? err.message : String(err) });
  }
  return out;
}
