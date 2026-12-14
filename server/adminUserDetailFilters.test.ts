import { describe, expect, it } from "vitest";
import { panelUserFiltersSchema } from "./adminUserMetrics";

// admin.panelUserDetail builds its stats row with panelUserFiltersSchema.
// It used to pass limit 500, which the schema rejects (max 100), so the
// admin user page returned 500 for every user.
describe("admin user detail filters", () => {
  it("rejects a limit above 100 (the old detail-page value)", () => {
    expect(() =>
      panelUserFiltersSchema.parse({ dateRangePreset: "30d", limit: 500, offset: 0 })
    ).toThrow();
  });

  it("accepts the detail page's narrowed query", () => {
    const parsed = panelUserFiltersSchema.parse({
      dateRangePreset: "30d",
      search: "someone@example.com",
      limit: 100,
      offset: 0,
    });
    expect(parsed.limit).toBe(100);
    expect(parsed.search).toBe("someone@example.com");
  });
});
