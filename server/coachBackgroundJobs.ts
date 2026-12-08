/**
 * Coach scripts in the background (COACH_BACKGROUND_SCRIPT=on, default off).
 *
 * Writing a script takes 2 to 4 minutes. Held open as one web request, the
 * page gave up at about 150 seconds ("Failed to fetch") while the server was
 * still writing, so people never saw their script. With the switch on, the
 * request only starts the work and returns a job id; the page asks for the
 * result every few seconds. The script is still saved to My Scripts as before.
 *
 * Jobs live in memory for 30 minutes (one web instance). A restart mid-job
 * loses the job; the page then says so and points to My Scripts.
 */
import { randomUUID } from "node:crypto";

export function coachBackgroundScriptOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.COACH_BACKGROUND_SCRIPT ?? "").trim().toLowerCase() === "on";
}

export type CoachJobState<T> =
  | { status: "running"; startedAt: number }
  | { status: "done"; startedAt: number; result: T }
  | { status: "error"; startedAt: number; errorMessage: string };

type Entry = { userId: number; state: CoachJobState<unknown>; updatedAt: number };

const TTL_MS = 30 * 60 * 1000;
const jobs = new Map<string, Entry>();

function prune(now: number): void {
  for (const [id, e] of Array.from(jobs.entries())) {
    if (now - e.updatedAt > TTL_MS) jobs.delete(id);
  }
}

/** Starts `run` without waiting for it. Never throws; failures are kept on the job. */
export function startCoachJob<T>(userId: number, run: () => Promise<T>, now = Date.now()): string {
  prune(now);
  const id = randomUUID();
  jobs.set(id, { userId, state: { status: "running", startedAt: now }, updatedAt: now });
  void (async () => {
    try {
      const result = await run();
      jobs.set(id, { userId, state: { status: "done", startedAt: now, result }, updatedAt: Date.now() });
      console.info("[CoachJob] done", { ms: Date.now() - now });
    } catch (err) {
      const errorMessage = err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.";
      jobs.set(id, { userId, state: { status: "error", startedAt: now, errorMessage }, updatedAt: Date.now() });
      console.warn("[CoachJob] failed", { ms: Date.now() - now, error: errorMessage.slice(0, 200) });
    }
  })();
  return id;
}

/** The job's state for its owner; null when unknown, expired or someone else's. */
export function getCoachJob<T>(userId: number, id: string): CoachJobState<T> | null {
  const e = jobs.get(id);
  if (!e || e.userId !== userId) return null;
  return e.state as CoachJobState<T>;
}

export function resetCoachJobsForTests(): void {
  jobs.clear();
}
