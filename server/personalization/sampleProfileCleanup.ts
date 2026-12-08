/**
 * One-time cleanup (PROFILE_SAMPLE_CLEANUP=on, default off): the old "How
 * SpyReels writes" dialog saved restaurant sample pillars and a placeholder
 * audience into people's profiles. This removes exactly that text. Safe to
 * run again: clean rows are skipped. Never throws.
 */
import { eq, or, like } from "drizzle-orm";
import { users } from "../../drizzle/schema";
import { getDb } from "../db";
import { SAMPLE_AUDIENCE, sampleProfileCleanupPatch } from "../../shared/writingProfile";

export function sampleProfileCleanupOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.PROFILE_SAMPLE_CLEANUP ?? "").trim().toLowerCase() === "on";
}

export async function runSampleProfileCleanup(): Promise<{ checked: number; cleaned: number } | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const rows = await db
      .select({ id: users.id, businessDescription: users.businessDescription, targetAudience: users.targetAudience })
      .from(users)
      .where(
        or(
          like(users.businessDescription, "%Content pillars: Profit levers, Menu design, Ops systems, Buildouts%"),
          eq(users.targetAudience, SAMPLE_AUDIENCE)
        )
      )
      .limit(5000);
    let cleaned = 0;
    for (const row of rows) {
      const patch = sampleProfileCleanupPatch(row);
      if (!patch) continue;
      await db.update(users).set(patch).where(eq(users.id, row.id));
      cleaned++;
    }
    console.info("[profile] sample_cleanup_done", { checked: rows.length, cleaned });
    return { checked: rows.length, cleaned };
  } catch (err) {
    console.warn("[profile] sample_cleanup_failed", { error: err instanceof Error ? err.message.slice(0, 160) : "error" });
    return null;
  }
}
