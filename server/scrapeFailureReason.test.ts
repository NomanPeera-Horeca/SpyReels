import { describe, expect, it } from "vitest";
import {
  classifyScrapeFailureMessage,
  shouldRefundInstagramFailure,
  shouldRefundVideoPlatformFailure,
} from "./scrapeFailureReason";

describe("classifyScrapeFailureMessage", () => {
  it("classifies confirmed missing handles", () => {
    expect(
      classifyScrapeFailureMessage(
        'User "@sista.media_" not found. Please check the username and try again.'
      )
    ).toBe("handle_not_found");
  });

  it("does not treat provider resolution failures as handle_not_found", () => {
    expect(
      classifyScrapeFailureMessage(
        "Instagram could not resolve @sista.media_ right now. This is usually temporary. Please try again in a few minutes."
      )
    ).toBe("instagram_rate_limited");
    expect(
      classifyScrapeFailureMessage(
        "We couldn't load @owner's profile right now. Please try again in a few minutes."
      )
    ).toBe("instagram_rate_limited");
  });

  it("does not treat a generic not-accessible message as handle_not_found", () => {
    expect(
      classifyScrapeFailureMessage(
        'User "@owner" not found or the profile is not accessible.'
      )
    ).toBe("unknown");
  });

  it("does not treat restricted media as handle_not_found or rate-limited", () => {
    expect(
      classifyScrapeFailureMessage(
        "Instagram is restricting access to this account's media. We found the creator, but can't retrieve their reels right now."
      )
    ).toBe("unknown");
  });

  it("keeps private and rate-limit classifications", () => {
    expect(
      classifyScrapeFailureMessage("The account @owner is private. Only public accounts can be analyzed.")
    ).toBe("account_private");
    expect(
      classifyScrapeFailureMessage("Instagram rate limit reached. Please wait a few minutes and try again.")
    ).toBe("instagram_rate_limited");
  });
});

describe("REFUND_FAILED_RESEARCH switch", () => {
  const on = { REFUND_FAILED_RESEARCH: "true" } as NodeJS.ProcessEnv;
  const off = {} as NodeJS.ProcessEnv;
  const privateErr = Object.assign(new Error("private"), { name: "InstagramPrivateAccountError" });

  it("keeps the old Instagram behaviour when off", () => {
    expect(shouldRefundInstagramFailure(privateErr, "account_private", off)).toBe(false);
    expect(shouldRefundInstagramFailure(new Error("x"), "handle_not_found", off)).toBe(false);
    expect(shouldRefundInstagramFailure(new Error("x"), "instagram_rate_limited", off)).toBe(true);
  });

  it("refunds private and not-found Instagram research when on", () => {
    expect(shouldRefundInstagramFailure(privateErr, "account_private", on)).toBe(true);
    expect(shouldRefundInstagramFailure(new Error("x"), "handle_not_found", on)).toBe(true);
    expect(shouldRefundInstagramFailure(new Error("x"), "account_too_large", on)).toBe(false);
  });

  it("refunds a user's TikTok/YouTube research only when on and nothing was found", () => {
    const base = { refundOnFailure: true, videosSaved: 0 };
    expect(shouldRefundVideoPlatformFailure({ ...base, env: off })).toBe(false);
    expect(shouldRefundVideoPlatformFailure({ ...base, env: on })).toBe(true);
    expect(shouldRefundVideoPlatformFailure({ ...base, videosSaved: 3, env: on })).toBe(false);
    expect(shouldRefundVideoPlatformFailure({ ...base, replaceExisting: true, env: on })).toBe(false);
    expect(shouldRefundVideoPlatformFailure({ videosSaved: 0, env: on })).toBe(false);
  });
});
