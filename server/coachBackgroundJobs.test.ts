import { beforeEach, describe, expect, it } from "vitest";
import { coachBackgroundScriptOn, getCoachJob, resetCoachJobsForTests, startCoachJob } from "./coachBackgroundJobs";
import { coachJudgeMaxRewrites } from "./coachScriptJudge";

const tick = () => new Promise(r => setTimeout(r, 0));

describe("coach scripts in the background", () => {
  beforeEach(() => resetCoachJobsForTests());

  it("is off unless COACH_BACKGROUND_SCRIPT=on", () => {
    expect(coachBackgroundScriptOn({})).toBe(false);
    expect(coachBackgroundScriptOn({ COACH_BACKGROUND_SCRIPT: "on" })).toBe(true);
  });

  it("runs the work without waiting and keeps the result for its owner only", async () => {
    let finish: (v: { id: number }) => void = () => {};
    const id = startCoachJob(7, () => new Promise<{ id: number }>(r => (finish = r)));
    expect(getCoachJob(7, id)?.status).toBe("running");
    expect(getCoachJob(8, id)).toBeNull();
    finish({ id: 42 });
    await tick();
    expect(getCoachJob(7, id)).toMatchObject({ status: "done", result: { id: 42 } });
  });

  it("keeps the error message when the work fails", async () => {
    const id = startCoachJob(7, async () => {
      throw new Error("You've used all your scripts this month");
    });
    await tick();
    expect(getCoachJob(7, id)).toMatchObject({ status: "error", errorMessage: "You've used all your scripts this month" });
    expect(getCoachJob(7, "nope")).toBeNull();
  });

  it("caps judge rewrites with COACH_JUDGE_MAX_REWRITES (default 2)", () => {
    expect(coachJudgeMaxRewrites({})).toBe(2);
    expect(coachJudgeMaxRewrites({ COACH_JUDGE_MAX_REWRITES: "1" })).toBe(1);
    expect(coachJudgeMaxRewrites({ COACH_JUDGE_MAX_REWRITES: "0" })).toBe(0);
    expect(coachJudgeMaxRewrites({ COACH_JUDGE_MAX_REWRITES: "9" })).toBe(2);
    expect(coachJudgeMaxRewrites({ COACH_JUDGE_MAX_REWRITES: "x" })).toBe(2);
  });
});
