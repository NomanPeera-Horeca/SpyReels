import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanOwnerHandle, findInstagramPostOwner, resetPublicPostOwnerForTests } from "./publicPostOwner";

beforeEach(() => {
  resetPublicPostOwnerForTests();
  delete process.env.PUBLIC_POST_OWNER_DAILY_CAP;
});

describe("who posted this Instagram video", () => {
  it("uses our library first and never pays when it knows", async () => {
    const provider = vi.fn(async () => "someoneelse");
    const r = await findInstagramPostOwner("DGx7pQ2sLm9", { library: async () => "chefana", provider });
    expect(r).toEqual({ found: true, username: "chefana" });
    expect(provider).not.toHaveBeenCalled();
  });
  it("asks the provider once, then remembers", async () => {
    const provider = vi.fn(async () => "chefana");
    await findInstagramPostOwner("DGx7pQ2sLm9", { library: async () => null, provider });
    const again = await findInstagramPostOwner("DGx7pQ2sLm9", { library: async () => null, provider });
    expect(again).toEqual({ found: true, username: "chefana" });
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it("stops paying after the daily cap", async () => {
    process.env.PUBLIC_POST_OWNER_DAILY_CAP = "1";
    const provider = vi.fn(async () => "chefana");
    await findInstagramPostOwner("AAAAAAA1", { library: async () => null, provider });
    const r = await findInstagramPostOwner("AAAAAAA2", { library: async () => null, provider });
    expect(r).toEqual({ found: false });
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it("rejects junk shortcodes and bad handles", async () => {
    expect(await findInstagramPostOwner("../x", { library: async () => "a", provider: async () => "a" })).toEqual({ found: false });
    expect(cleanOwnerHandle("@Chef.Ana")).toBe("chef.ana");
    expect(cleanOwnerHandle("")).toBeNull();
  });
});
