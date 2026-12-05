import { describe, expect, it } from "vitest";
import { followToLiveItem } from "./state";

type Row = { id: string; status: "suggested" | "confirmed" | "superseded" | "dismissed" };

function finder(rows: Record<string, Row>) {
  return async (previousId: string) => rows[previousId] ?? null;
}

describe("followToLiveItem", () => {
  it("returns a live item unchanged", async () => {
    const start: Row = { id: "a", status: "confirmed" };
    await expect(followToLiveItem(start, finder({}))).resolves.toBe(start);
  });

  it("follows a double save to the newest version", async () => {
    const start: Row = { id: "a", status: "superseded" };
    const b: Row = { id: "b", status: "superseded" };
    const c: Row = { id: "c", status: "confirmed" };
    await expect(followToLiveItem(start, finder({ a: b, b: c }))).resolves.toBe(c);
  });

  it("keeps the start item when nothing newer is live (a delete)", async () => {
    const start: Row = { id: "a", status: "superseded" };
    await expect(followToLiveItem(start, finder({}))).resolves.toBe(start);
    const gone: Row = { id: "b", status: "dismissed" };
    await expect(followToLiveItem(start, finder({ a: gone }))).resolves.toBe(start);
  });

  it("stops on a loop", async () => {
    const a: Row = { id: "a", status: "superseded" };
    const b: Row = { id: "b", status: "superseded" };
    await expect(followToLiveItem(a, finder({ a: b, b: a }))).resolves.toBe(a);
  });
});
