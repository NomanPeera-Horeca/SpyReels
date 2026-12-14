import { notifyOwnerViaTelegram } from "../telegramBot";
import { sendOwnerAlertEmail } from "../utils/email";

/**
 * Owner alerting for production failures.
 *
 * PostHog Error Tracking already captures exceptions; this module is the
 * proactive "page the owner" layer. Send a Telegram message to the owner's
 * connected account, throttled so a crashing loop or flaky vendor never
 * floods the chat:
 *
 *  - same (kind + message) is only sent once per 10 minutes
 *  - at most one alert per minute globally
 *  - suppressed occurrences are folded into the next send as a count
 *
 * Billing alerts (kind ending in "_out_of_credit(s)" or "_low_balance", e.g.
 * anthropic, openai, deepgram, scrapecreators) are also emailed to
 * ALERT_EMAIL (or ADMIN_EMAIL), at most once per provider every 6 hours, so a
 * provider running dry is noticed the same day even without Telegram.
 *
 * Fire-and-forget: this never throws into the request/background path.
 */

const GLOBAL_MIN_INTERVAL_MS = 60_000;
const DEDUPE_WINDOW_MS = 10 * 60_000;
const MAX_TEXT_LENGTH = 1800;

const lastAlertByKey = new Map<string, number>();
const suppressedByKey = new Map<string, number>();
const sentByKind = new Map<string, number>();
let lastGlobalAlertAt = 0;

const BILLING_EMAIL_INTERVAL_MS = 6 * 60 * 60_000;
const lastBillingEmailAt = new Map<string, number>();

/** A provider ran out of credit, or is about to. Pure; exported for tests. */
export function isBillingAlertKind(kind: string): boolean {
  return /_(out_of_credits?|low_balance)$/.test(kind);
}

/** Where billing alerts are emailed (ALERT_EMAIL, else ADMIN_EMAIL), or null. Pure; exported for tests. */
export function billingAlertEmail(env: Record<string, string | undefined> = process.env): string | null {
  const to = (env.ALERT_EMAIL ?? "").trim() || (env.ADMIN_EMAIL ?? "").trim();
  return to.includes("@") ? to : null;
}

/** Email a billing alert (out of credit / low balance), once per kind per 6 hours. Never throws. */
function emailBillingAlert(kind: string, message: string, now: number): void {
  if (!isBillingAlertKind(kind)) return;
  const to = billingAlertEmail();
  if (!to) return;
  if ((lastBillingEmailAt.get(kind) ?? 0) + BILLING_EMAIL_INTERVAL_MS > now) return;
  lastBillingEmailAt.set(kind, now);
  void Promise.resolve()
    .then(() => sendOwnerAlertEmail(to, kind, message))
    .then(() => {
      deliveryCounts.set("email_sent", (deliveryCounts.get("email_sent") ?? 0) + 1);
    })
    .catch(err => {
      deliveryCounts.set("email_failed", (deliveryCounts.get("email_failed") ?? 0) + 1);
      console.warn("[monitoring] billing alert email failed:", err instanceof Error ? err.message : err);
      console.error(`[ops] alert_undelivered channel=email reason=send_failed kind=${kind}`);
    });
}

export function resetBillingAlertEmailsForTests(): void {
  lastBillingEmailAt.clear();
}
let totalSent = 0;
let totalSuppressed = 0;

export interface AlertContext {
  kind: string;
  message?: string;
  error?: unknown;
  jobId?: string;
}

function shortMessage(input: AlertContext): string {
  let fromErr = "";
  const err = input.error;
  if (err instanceof Error) {
    fromErr = err.message || err.name;
  } else if (err != null) {
    fromErr = typeof err === "string" ? err : String(err);
  }
  return (input.message?.trim() || fromErr.trim() || "unknown error").slice(0, 200);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildTelegramText(
  kind: string,
  message: string,
  input: AlertContext,
  suppressedCount: number
): string {
  const err = input.error;
  const stackTail =
    err instanceof Error && err.stack
      ? err.stack.split("\n").slice(0, 4).join("\n")
      : "";
  const lines: string[] = [
    "[SpyReels Alert] " + escapeHtml(kind),
    "Message: " + escapeHtml(message),
  ];
  if (input.jobId) {
    lines.push("Job: " + escapeHtml(input.jobId));
  }
  if (stackTail.trim()) {
    lines.push("<pre>" + escapeHtml(stackTail) + "</pre>");
  }
  if (suppressedCount > 0) {
    lines.push("(" + String(suppressedCount) + " more suppressed since last)");
  }
  lines.push("UTC: " + new Date().toISOString());
  return lines.join("\n\n").slice(0, MAX_TEXT_LENGTH);
}

export function alertOwnerThrottled(input: AlertContext): void {
  try {
    const message = shortMessage(input);
    const key = `${input.kind}::${message.toLowerCase().slice(0, 140)}`;
    const now = Date.now();
    // Billing emails have their own throttle, so a busy minute never drops one.
    emailBillingAlert(input.kind, message, now);

    const sawRecently = (lastAlertByKey.get(key) ?? 0) + DEDUPE_WINDOW_MS > now;
    const globallyThrottled = lastGlobalAlertAt + GLOBAL_MIN_INTERVAL_MS > now;
    if (sawRecently || globallyThrottled) {
      suppressedByKey.set(key, (suppressedByKey.get(key) ?? 0) + 1);
      totalSuppressed += 1;
      return;
    }

    lastAlertByKey.set(key, now);
    lastGlobalAlertAt = now;
    totalSent += 1;
    sentByKind.set(input.kind, (sentByKind.get(input.kind) ?? 0) + 1);

    const suppressedCount = suppressedByKey.get(key) ?? 0;
    suppressedByKey.set(key, 0);

    const trace = input.error instanceof Error ? `\n${input.error.stack ?? ""}` : "";
    console.error(`[Alert] ${input.kind}: ${message}${trace}`);

    void notifyOwnerViaTelegram(
      buildTelegramText(input.kind, message, input, suppressedCount)
    )
      .then(outcome => noteTelegramDelivery(input.kind, outcome, Date.now()))
      .catch(() => noteTelegramDelivery(input.kind, "failed", Date.now()));
  } catch (err) {
    console.error("[monitoring] alert pipeline failed:", err);
  }
}

/**
 * Delivery monitoring: an alert that reached nobody is itself an incident.
 * Every Telegram outcome is counted; when an alert could not be delivered,
 * one "[ops] alert_undelivered" line is logged (at most once an hour per
 * reason) so log-based monitoring and the heartbeat can see that the
 * owner is not being reached.
 */
const UNDELIVERED_LOG_INTERVAL_MS = 60 * 60_000;
const deliveryCounts = new Map<string, number>();
const lastUndeliveredLogAt = new Map<string, number>();

export function noteTelegramDelivery(kind: string, outcome: string, now: number): void {
  deliveryCounts.set(outcome, (deliveryCounts.get(outcome) ?? 0) + 1);
  if (outcome === "sent") return;
  const last = lastUndeliveredLogAt.get(outcome);
  if (last !== undefined && last + UNDELIVERED_LOG_INTERVAL_MS > now) return;
  lastUndeliveredLogAt.set(outcome, now);
  console.error(`[ops] alert_undelivered channel=telegram reason=${outcome} kind=${kind}`);
}

export function getAlertDeliveryCounts(): Record<string, number> {
  return Object.fromEntries(deliveryCounts);
}

export function resetAlertDeliveryForTests(): void {
  deliveryCounts.clear();
  lastUndeliveredLogAt.clear();
}

export function getAlertTelemetry(): {
  totalSent: number;
  totalSuppressed: number;
  byKind: Record<string, number>;
} {
  return {
    totalSent,
    totalSuppressed,
    byKind: Object.fromEntries(sentByKind),
  };
}

/** Express error middleware: alert on any unhandled error, then keep the default behaviour. */
export const expressAlertErrorHandler: import("express").ErrorRequestHandler = (
  err,
  _req,
  _res,
  next
) => {
  alertOwnerThrottled({ kind: "express", error: err });
  next(err);
};