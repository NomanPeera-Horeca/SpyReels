import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ invokeLLM: vi.fn() }));
const judge = vi.hoisted(() => ({
  invokeCoachScriptJudge: vi.fn(),
  judgeAndImproveCoachScript: vi.fn(),
  rewriteCoachScriptWithJudgeDirectives: vi.fn(),
}));
const fakeDb = vi.hoisted(() => {
  const state = {
    row: null as Record<string, unknown> | null,
    updates: [] as Array<Record<string, unknown>>,
    affectedRows: 1,
  };
  const db = {
    insert: () => ({
      values: async (values: Record<string, unknown>) => {
        state.row = { id: 7, productionNotesStatus: null, ...values };
        return [{ insertId: 7 }];
      },
    }),
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => (state.row ? [state.row] : []) }),
      }),
    }),
    update: () => ({
      set: (fields: Record<string, unknown>) => ({
        where: async () => {
          state.updates.push(fields);
          return [{ affectedRows: state.affectedRows }];
        },
      }),
    }),
  };
  return { state, db };
});

vi.mock("./_core/llm", () => llm);
vi.mock("./coachScriptJudge", () => judge);
vi.mock("./db", () => ({ getDb: async () => fakeDb.db }));
vi.mock("./viralPosts/searchIdeas", () => ({ searchPhrasesBlockForWorkspace: async () => "" }));
vi.mock("./stripe/stripe-service", () => ({
  checkUsageLimit: async () => ({ allowed: true, used: 0, limit: 10 }),
  incrementUsage: async () => undefined,
}));
vi.mock("./coachConstraintCorrection", () => ({
  enforceCoachScriptConstraints: async (args: { generated: Record<string, unknown> }) => ({
    generated: args.generated,
    correctionCount: 0,
    deterministicFallbackUsed: false,
  }),
}));

import { generateCoachScriptForWorkspace } from "./studioGenerateScript";
import { planCoachStrategyOneCall } from "./coachStrategyPlanner";

const draft = {
  title: "Draft title",
  hook: "Most cafes lose money on this one drink.",
  explain: "It looks cheap to make.",
  illustrate: "We costed it out last week.",
  teach: "Price it by labour, not beans.",
  cta: "",
};
const rewrite = { ...draft, hook: "This one drink quietly costs cafes money." };

function scores(overallScore: number, viewerSense: number, verdictPass = false) {
  return {
    overallScore,
    hookEffectiveness: overallScore,
    viewerSense,
    nicheFit: 8,
    skipRatePrediction: 7,
    ctaQuality: 7,
    verdictPass,
    criticalIssues: ["hook is vague"],
    rewriteDirectives: "sharpen the hook",
  };
}

const profile = {
  niche: "Cafe owners",
  nicheSlug: "cafe",
  targetAudience: "Small cafe owners",
  brandDescription: null,
} as never;

function run() {
  return generateCoachScriptForWorkspace({
    userId: 1,
    workspaceId: "ws",
    openId: "open",
    description: "why one drink loses money",
    rawCreatorIdea: "why one drink loses money",
    skipUsageCheck: true,
    profileOverride: profile,
    audienceResearchBlock: "(research)",
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  fakeDb.state.row = null;
  fakeDb.state.updates = [];
  fakeDb.state.affectedRows = 1;
  vi.clearAllMocks();
  llm.invokeLLM.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(draft) } }], usage: {} });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("COACH_BACKGROUND_REWRITE", () => {
  it("off: the judge and rewrite run before the script is returned (unchanged)", async () => {
    judge.judgeAndImproveCoachScript.mockResolvedValue({ generated: rewrite, judge: scores(6, 7), regenCount: 1 });
    const script = await run();
    expect(judge.judgeAndImproveCoachScript).toHaveBeenCalledTimes(1);
    expect(judge.invokeCoachScriptJudge).not.toHaveBeenCalled();
    expect(script.hook).toBe(rewrite.hook);
    await flush();
    expect(fakeDb.state.updates).toHaveLength(0);
  });

  it("on: returns the first draft after one check, then saves a better rewrite", async () => {
    vi.stubEnv("COACH_BACKGROUND_REWRITE", "on");
    judge.invokeCoachScriptJudge.mockResolvedValueOnce(scores(5, 4)).mockResolvedValueOnce(scores(7, 7, true));
    judge.rewriteCoachScriptWithJudgeDirectives.mockResolvedValue(rewrite);

    const script = await run();
    expect(judge.judgeAndImproveCoachScript).not.toHaveBeenCalled();
    expect(script.hook).toBe(draft.hook);
    expect(JSON.parse(script.productionNotes ?? "{}").coachJudge).toMatchObject({ overallScore: 5, regenCount: 0 });

    await vi.waitFor(() => expect(fakeDb.state.updates).toHaveLength(1));
    const saved = fakeDb.state.updates[0];
    expect(saved.hook).toBe(rewrite.hook);
    expect(JSON.parse(String(saved.productionNotes)).coachJudge).toMatchObject({
      overallScore: 7,
      verdictPass: true,
      regenCount: 1,
    });
  });

  it("on: keeps the first draft when the rewrite is not better", async () => {
    vi.stubEnv("COACH_BACKGROUND_REWRITE", "on");
    judge.invokeCoachScriptJudge.mockResolvedValueOnce(scores(6, 6)).mockResolvedValueOnce(scores(6, 6));
    judge.rewriteCoachScriptWithJudgeDirectives.mockResolvedValue(rewrite);

    await run();
    await vi.waitFor(() => expect(judge.invokeCoachScriptJudge).toHaveBeenCalledTimes(2));
    await flush();
    expect(fakeDb.state.updates).toHaveLength(0);
  });

  it("on: no rewrite at all when the first draft passes", async () => {
    vi.stubEnv("COACH_BACKGROUND_REWRITE", "on");
    judge.invokeCoachScriptJudge.mockResolvedValueOnce(scores(8, 8, true));

    await run();
    await flush();
    expect(judge.rewriteCoachScriptWithJudgeDirectives).not.toHaveBeenCalled();
    expect(fakeDb.state.updates).toHaveLength(0);
  });

  it("on: a failed rewrite leaves the first draft and does not throw", async () => {
    vi.stubEnv("COACH_BACKGROUND_REWRITE", "on");
    judge.invokeCoachScriptJudge.mockResolvedValueOnce(scores(5, 4));
    judge.rewriteCoachScriptWithJudgeDirectives.mockRejectedValue(new Error("Too many requests"));

    const script = await run();
    expect(script.hook).toBe(draft.hook);
    await flush();
    expect(fakeDb.state.updates).toHaveLength(0);
  });
});

describe("planCoachStrategyOneCall", () => {
  const direction = (id: string) => ({
    id,
    angle: `angle ${id}`,
    viewerPromise: "promise",
    hookDirection: "tension",
    narrativeShape: "open to payoff",
    whyItCouldWin: "because",
  });
  const score = (id: string, intentFidelity: number) => ({
    id,
    intentFidelity,
    hookPotential: 8,
    viewerClarity: 8,
    originality: 7,
    overall: 8,
  });
  const args = { rawIdea: "why one drink loses money", niche: "Cafe owners", targetAudience: "Small cafe owners" };

  it("returns the angles and the pick from one AI call", async () => {
    llm.invokeLLM.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              intentSummary: "Explain why one drink loses money",
              creatorConstraints: [],
              directions: [direction("A"), direction("B"), direction("C")],
              selection: {
                scores: [score("A", 9), score("B", 8), score("C", 7)],
                selectedId: "B",
                selectionReason: "Clearest",
                developedAngle: "Two sentences. Here.",
                hookDirection: "Surprise",
                narrativePlan: ["open", "proof", "payoff"],
                mustPreserve: [],
              },
            }),
          },
        },
      ],
      usage: {},
    });
    const planned = await planCoachStrategyOneCall(args);
    expect(llm.invokeLLM).toHaveBeenCalledTimes(1);
    expect(planned?.draft.directions).toHaveLength(3);
    expect(planned?.selection.selectedId).toBe("B");
  });

  it("returns null (so the two-call path runs) when the pick is missing", async () => {
    llm.invokeLLM.mockResolvedValueOnce({
      choices: [
        {
          message: {
            content: JSON.stringify({
              intentSummary: "x",
              creatorConstraints: [],
              directions: [direction("A"), direction("B"), direction("C")],
            }),
          },
        },
      ],
      usage: {},
    });
    expect(await planCoachStrategyOneCall(args)).toBeNull();
  });

  it("returns null when the AI call fails", async () => {
    llm.invokeLLM.mockRejectedValueOnce(new Error("Too many requests"));
    expect(await planCoachStrategyOneCall(args)).toBeNull();
  });
});
