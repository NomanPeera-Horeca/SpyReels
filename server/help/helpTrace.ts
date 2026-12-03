/**
 * Every help-chat answer is recorded in PostHog's AI section (LLM analytics)
 * so the team can read what people asked, what the AI said, and which
 * answers got a thumbs down. Fire-and-forget: never blocks or breaks a reply.
 */
import type { HelpAction, HelpMessage, HelpUsage } from "./helpChat";

export type HelpTraceInput = {
  traceId: string;
  distinctId: string;
  signedIn: boolean;
  planName: string | null;
  page: string | null;
  history: HelpMessage[];
  answerText: string;
  actions: HelpAction[];
  suggestPerson: boolean;
  usage: HelpUsage | null;
  error?: string | null;
  limited?: boolean;
};

/** PostHog `$ai_generation` event properties. Pure. */
export function helpGenerationProperties(t: HelpTraceInput): Record<string, unknown> {
  const lastQuestion = [...t.history].reverse().find(m => m.role === "user")?.content ?? "";
  return {
    $ai_trace_id: t.traceId,
    $ai_span_name: "help_chat",
    $ai_model: t.usage?.model ?? null,
    $ai_provider: t.usage?.provider ?? "anthropic",
    $ai_input: t.history.slice(-16).map(m => ({ role: m.role, content: m.content.slice(0, 4000) })),
    $ai_output_choices: [{ role: "assistant", content: t.answerText.slice(0, 4000) }],
    $ai_input_tokens: t.usage?.inputTokens ?? null,
    $ai_output_tokens: t.usage?.outputTokens ?? null,
    $ai_total_cost_usd: t.usage?.costUsd ?? null,
    $ai_latency: t.usage ? t.usage.latencyMs / 1000 : null,
    $ai_is_error: Boolean(t.error),
    $ai_error: t.error ?? null,
    help_question: lastQuestion.slice(0, 1000),
    help_answer: t.answerText.slice(0, 2000),
    help_actions: t.actions.map(a => a.key),
    help_suggested_person: t.suggestPerson,
    help_limited: Boolean(t.limited),
    help_page: t.page,
    help_signed_in: t.signedIn,
    help_plan: t.planName,
    help_turn: t.history.filter(m => m.role === "user").length,
  };
}

export function recordHelpGeneration(t: HelpTraceInput, capture?: (e: { distinctId: string; event: string; properties: Record<string, unknown> }) => Promise<void>): void {
  try {
    const props = helpGenerationProperties(t);
    const send =
      capture ??
      (async (e: { distinctId: string; event: string; properties: Record<string, unknown> }) => {
        const { capturePostHogEvent } = await import("../analytics/posthogServer");
        await capturePostHogEvent(e);
      });
    void send({ distinctId: t.distinctId, event: "$ai_generation", properties: props }).catch(() => {});
  } catch {
    /* never break a reply */
  }
}
