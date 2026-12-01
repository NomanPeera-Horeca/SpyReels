import { describe, expect, it, vi } from "vitest";

/**
 * A brand-new user has no subscriptions row yet. Starting a research makes
 * several requests check the plan at once; each creates the free row. The
 * second create used to fail on the unique userId and crash the request
 * (seen as 500s on tiktokScrape.start / youtubeScrape.start, Nov 2026).
 */
const rows = new Map<number, { userId: number; plan: string; status: string }>();
let duplicateInsertsWithoutUpsert = 0;

function fakeDb() {
  return {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => [] as unknown[] }),
      }),
    }),
    insert: () => ({
      values: (v: { userId: number; plan: string; status: string }) => {
        const run = async (upsert: boolean) => {
          if (rows.has(v.userId)) {
            if (!upsert) {
              duplicateInsertsWithoutUpsert += 1;
              throw new Error("Duplicate entry for key 'subscriptions.userId'");
            }
            return;
          }
          rows.set(v.userId, v);
        };
        return {
          onDuplicateKeyUpdate: () => run(true),
          then: (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) => run(false).then(res, rej),
        };
      },
    }),
  };
}

vi.mock("../db", () => ({ getDb: async () => fakeDb() }));
vi.mock("../utils/email.js", () => ({ sendPaymentConfirmationEmail: vi.fn() }));

describe("getUserSubscription for a new user", () => {
  it("two checks at the same moment both succeed and give the free plan", async () => {
    process.env.STRIPE_SECRET_KEY ||= "sk_test_dummy";
    const { getUserSubscription } = await import("./stripe-service-core");
    const [a, b] = await Promise.all([getUserSubscription(4242), getUserSubscription(4242)]);
    expect(a.plan).toBe("free");
    expect(b.plan).toBe("free");
    expect(rows.get(4242)?.plan).toBe("free");
    expect(duplicateInsertsWithoutUpsert).toBe(0);
  });
});
