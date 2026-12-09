import { Resend } from "resend";
import { appOrigin } from "@shared/spyreelsOrigins";

let resendClient: Resend | null = null;

type SendPayload = Parameters<Resend["emails"]["send"]>[0];
type SendResult = Awaited<ReturnType<Resend["emails"]["send"]>>;

/**
 * Resend reports most failures (rejected key, unverified sender, bad
 * address) in the result, not by throwing. Callers here all `await` the
 * send and treat "no throw" as delivered, so an invalid key used to fail
 * silently (password resets, welcome emails, owner alerts). Throw instead.
 * Pure; exported for tests.
 */
export function throwOnResendError(result: SendResult): SendResult {
  const err = (result as { error?: { message?: string; name?: string } | null })?.error;
  if (err) throw new Error(`Resend rejected the email: ${err.message ?? err.name ?? "unknown error"}`);
  return result;
}

function getResend(): { emails: { send: (payload: SendPayload) => Promise<SendResult> } } {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) {
    throw new Error("RESEND_API_KEY is not configured");
  }
  if (!resendClient) {
    resendClient = new Resend(key);
  }
  const client = resendClient;
  return {
    emails: {
      send: async (payload: SendPayload) => throwOnResendError(await client.emails.send(payload)),
    },
  };
}

export async function sendWelcomeEmail(toEmail: string, firstName: string) {
  const safeName = firstName?.trim() || "there";

  await getResend().emails.send({
    from: "Noah Perry <noah.perry@mail.spyreels.ai>",
    to: toEmail,
    subject: "Welcome to SpyReels",
    tags: [{ name: "template", value: "welcome" }],
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
        <h2 style="margin: 0 0 16px;">Welcome to SpyReels, ${safeName}!</h2>
        <p style="margin: 0 0 12px; line-height: 1.6;">
          You are in. SpyReels helps you quickly turn ideas into high-performing short-form content.
        </p>
        <p style="margin: 0 0 12px; line-height: 1.6;">
          We are excited to help you create, test, and scale your reels workflow.
        </p>
        <p style="margin: 0; line-height: 1.6;">
          - The SpyReels Team
        </p>
      </div>
    `,
  });
}

export async function sendPasswordResetEmail(toEmail: string, resetLink: string) {
  await getResend().emails.send({
    from: "Noah Perry <noah.perry@mail.spyreels.ai>",
    to: toEmail,
    subject: "Reset your SpyReels password",
    tags: [{ name: "template", value: "password_reset" }],
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
        <h2 style="margin: 0 0 16px;">Reset your password</h2>
        <p style="margin: 0 0 12px; line-height: 1.6;">
          We received a request to reset your SpyReels password.
        </p>
        <p style="margin: 0 0 16px; line-height: 1.6;">
          Click the button below to set a new password. This link expires in 1 hour.
        </p>
        <a
          href="${resetLink}"
          style="display: inline-block; background: #7c3aed; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 600; margin-bottom: 16px;"
        >
          Reset Password
        </a>
        <p style="margin: 0; line-height: 1.6;">
          If you did not request this, you can safely ignore this email.
        </p>
      </div>
    `,
  });
}

const PROVIDER_NAMES: Record<string, { name: string; topUp: string }> = {
  anthropic: { name: "Claude (Anthropic)", topUp: "https://console.anthropic.com/settings/billing" },
  openai: { name: "OpenAI", topUp: "https://platform.openai.com/settings/organization/billing" },
  deepgram: { name: "Deepgram", topUp: "https://console.deepgram.com" },
  scrapecreators: { name: "ScrapeCreators", topUp: "https://app.scrapecreators.com" },
};

/** Owner alert: a provider ran out of credit or is low. `kind` is e.g. "openai_out_of_credit", "deepgram_low_balance". */
export async function sendOwnerAlertEmail(toEmail: string, kind: string, message: string) {
  const low = /_low_balance$/.test(kind);
  const provider = kind.replace(/_(out_of_credits?|low_balance)$/, "");
  const info = PROVIDER_NAMES[provider] ?? { name: provider, topUp: "" };
  const headline = low ? `${info.name} balance is low` : `${info.name} is out of credit`;
  await getResend().emails.send({
    from: "SpyReels Alerts <noah.perry@mail.spyreels.ai>",
    to: toEmail,
    subject: `SpyReels: ${headline}`,
    tags: [{ name: "template", value: "owner_billing_alert" }],
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
        <h2 style="margin: 0 0 16px;">${escapeHtml(headline)}</h2>
        <p style="margin: 0 0 12px; line-height: 1.6;">${escapeHtml(message)}</p>
        ${
          info.topUp
            ? `<p style="margin: 0 0 12px; line-height: 1.6;">Top up here: <a href="${info.topUp}">${escapeHtml(info.topUp)}</a></p>`
            : ""
        }
        <p style="margin: 0; line-height: 1.6; color: #6b7280;">You get this at most once every 6 hours per provider.</p>
      </div>
    `,
  });
}

/** Owner email while the data provider is down ("still down" / "back to normal"). */
export async function sendProviderOutageEmail(toEmail: string, subject: string, lines: string[]) {
  await getResend().emails.send({
    from: "SpyReels Alerts <noah.perry@mail.spyreels.ai>",
    to: toEmail,
    subject,
    tags: [{ name: "template", value: "owner_provider_outage" }],
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
        <h2 style="margin: 0 0 16px;">${escapeHtml(subject.replace(/^SpyReels: /, ""))}</h2>
        ${lines.map(l => `<p style="margin: 0 0 12px; line-height: 1.6;">${escapeHtml(l)}</p>`).join("")}
      </div>
    `,
  });
}

/** Plain report to the owner (weekly quality review). Lines starting with two spaces are shown indented. */
export async function sendOwnerReportEmail(toEmail: string, subject: string, lines: string[]) {
  await getResend().emails.send({
    from: "SpyReels Alerts <noah.perry@mail.spyreels.ai>",
    to: toEmail,
    subject,
    tags: [{ name: "template", value: "owner_quality_report" }],
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 640px; margin: 0 auto; color: #111827;">
        <h2 style="margin: 0 0 16px;">${escapeHtml(subject.replace(/^SpyReels: /, ""))}</h2>
        ${lines
          .map(l =>
            l.startsWith("  ")
              ? `<p style="margin: 0 0 6px 20px; line-height: 1.5; color: #4b5563;">${escapeHtml(l.trim())}</p>`
              : `<p style="margin: 12px 0 8px; line-height: 1.6;">${escapeHtml(l)}</p>`
          )
          .join("")}
      </div>
    `,
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Short preview for transactional subject lines (e.g. Hooks for "How I cut my food..."). */
function hookEmailSubjectNiche(niche: string, maxLen = 40): string {
  const trimmed = niche.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen).trim()}...`;
}

function formatHookPatternLabel(pattern: string): string {
  return pattern
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function buildHookGeneratorEmailBodies(
  hooks: Array<{ hook: string; onScreenText?: string; pattern: string; reasoning: string }>,
  targetAudience: string
): { text: string; html: string } {
  const hooksBlock = hooks
    .map((h, i) => {
      const patternLabel = formatHookPatternLabel(h.pattern);
      const onScreen = h.onScreenText?.trim()
        ? `\n   On-screen: ${h.onScreenText}`
        : "";
      return `${i + 1}. ${h.hook}${onScreen}\n   Pattern: ${patternLabel}: ${h.reasoning}`;
    })
    .join("\n\n");

  const text = `Hi,

Here are the viral hook ideas from your spyreels.ai search.

Generated for ${targetAudience}

${hooksBlock}

These are AI-generated based on viral Reels patterns we've analyzed. If you want to save these or generate more, you can do that on your dashboard:

${appOrigin()}/dashboard

Cheers,
Noah
SpyReels.ai`;

  const hooksHtml = hooks
    .map((h, i) => {
      const patternLabel = formatHookPatternLabel(h.pattern);
      const onScreenHtml = h.onScreenText?.trim()
        ? `<br><span style="color: #777;">On-screen: ${escapeHtml(h.onScreenText)}</span>`
        : "";
      return `<p style="margin: 0 0 16px; line-height: 1.5;">${i + 1}. ${escapeHtml(h.hook)}${onScreenHtml}<br>
<span style="color: #555;">Pattern: ${escapeHtml(patternLabel)}: ${escapeHtml(h.reasoning)}</span></p>`;
    })
    .join("");

  const dashboardUrl = `${appOrigin()}/dashboard`;
  const html = `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 15px; line-height: 1.5; color: #111;">
<p style="margin: 0 0 16px;">Hi,</p>
<p style="margin: 0 0 16px;">Here are the viral hook ideas from your spyreels.ai search.</p>
<p style="margin: 0 0 16px; color: #555;">Generated for ${escapeHtml(targetAudience)}</p>
${hooksHtml}
<p style="margin: 16px 0;">These are AI-generated based on viral Reels patterns we've analyzed. If you want to save these or generate more, you can do that on your dashboard:</p>
<p style="margin: 0 0 16px;"><a href="${dashboardUrl}" style="color: #111;">${dashboardUrl}</a></p>
<p style="margin: 0;">Cheers,<br>Noah<br>SpyReels.ai</p>
</div>`;

  return { text, html };
}

export async function sendHookGeneratorHooksEmail(
  toEmail: string,
  niche: string,
  hooks: Array<{ hook: string; onScreenText?: string; pattern: string; reasoning: string }>,
  targetAudience: string
) {
  const subjectPreview = hookEmailSubjectNiche(niche);
  const subject = `Viral hooks for "${subjectPreview}"`;
  const { text, html } = buildHookGeneratorEmailBodies(hooks, targetAudience);

  await getResend().emails.send({
    from: "Noah Perry <noah.perry@mail.spyreels.ai>",
    to: toEmail,
    subject,
    text,
    html,
  });
}

export async function sendPaymentConfirmationEmail(
  toEmail: string,
  firstName: string,
  planName: string,
  planPrice: string,
  nextBillingDate: string
) {
  const { sendPaymentConfirmationEmail: sendEmail } = await import("./email.js");
  return sendEmail(toEmail, firstName, planName, planPrice, nextBillingDate);
}

export async function sendWatermarkDownloadReadyEmail(
  toEmail: string,
  firstName: string,
  downloadUrl: string
): Promise<void> {
  const { sendWatermarkDownloadReadyEmail: sendEmail } = await import(
    "./email.js"
  );
  return sendEmail(toEmail, firstName, downloadUrl);
}

export async function sendViralPostsPaidReminderEmail(
  toEmail: string,
  name: string
): Promise<void> {
  const { sendViralPostsPaidReminderEmail: sendEmail } = await import(
    "./email.js"
  );
  return sendEmail(toEmail, name);
}

export async function sendViralPostsUnpaidReminderEmail(
  toEmail: string,
  name: string
): Promise<void> {
  const { sendViralPostsUnpaidReminderEmail: sendEmail } = await import(
    "./email.js"
  );
  return sendEmail(toEmail, name);
}

/** Founder outreach (admin panel). Plain text only. */
export async function sendOutreachPlainTextEmail(
  toEmail: string,
  subject: string,
  body: string
): Promise<string> {
  const result = await getResend().emails.send({
    from: "Noah Perry <noah.perry@mail.spyreels.ai>",
    replyTo: "noah.perry@spyreels.ai",
    to: toEmail,
    subject,
    text: body,
    tags: [{ name: "template", value: "admin_outreach" }],
  });

  if (result.error) {
    throw new Error(result.error.message);
  }

  return result.data?.id ?? "";
}

export async function sendScriptGenerationReportEmail(
  toEmail: string,
  subject: string,
  html: string,
  text: string
): Promise<void> {
  await getResend().emails.send({
    from: "Noah Perry <noah.perry@mail.spyreels.ai>",
    to: toEmail,
    subject,
    text,
    html,
    tags: [{ name: "template", value: "script_generation_report" }],
  });
}

const FEATURE_REQUEST_INBOX = "noah.perry@spyreels.ai";

export async function sendFeatureRequestEmail(args: {
  title: string;
  details: string;
  userId: number;
  userName: string | null;
  userEmail: string | null;
}): Promise<void> {
  const safeTitle = args.title.trim();
  const safeDetails = args.details.trim();
  const displayName = args.userName?.trim() || "SpyReels user";
  const replyTo = args.userEmail?.trim() || FEATURE_REQUEST_INBOX;

  const text = [
    `Feature request: ${safeTitle}`,
    "",
    safeDetails,
    "",
    "---",
    `From: ${displayName}`,
    `Email: ${args.userEmail?.trim() || "not set"}`,
    `User ID: ${args.userId}`,
  ].join("\n");

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
      <h2 style="margin: 0 0 16px;">Feature request</h2>
      <p style="margin: 0 0 8px;"><strong>Title:</strong> ${escapeHtml(safeTitle)}</p>
      <p style="margin: 0 0 16px; white-space: pre-wrap; line-height: 1.6;">${escapeHtml(safeDetails)}</p>
      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 16px 0;" />
      <p style="margin: 0; line-height: 1.6; color: #4b5563; font-size: 14px;">
        From: ${escapeHtml(displayName)}<br />
        Email: ${escapeHtml(args.userEmail?.trim() || "not set")}<br />
        User ID: ${args.userId}
      </p>
    </div>
  `;

  const result = await getResend().emails.send({
    from: "SpyReels <noah.perry@mail.spyreels.ai>",
    to: FEATURE_REQUEST_INBOX,
    replyTo,
    subject: `Feature request: ${safeTitle.slice(0, 80)}`,
    text,
    html,
    tags: [{ name: "template", value: "feature_request" }],
  });

  if (result.error) {
    throw new Error(result.error.message);
  }
}

export async function sendCoachScriptFeedbackEmail(args: {
  rating: "up" | "down";
  reasonLabel: string | null;
  note: string | null;
  scriptId: number;
  scriptTitle: string;
  scriptHook: string;
  userId: number;
  userName: string | null;
  userEmail: string | null;
}): Promise<void> {
  const displayName = args.userName?.trim() || "SpyReels user";
  const replyTo = args.userEmail?.trim() || FEATURE_REQUEST_INBOX;
  const ratingLabel = args.rating === "up" ? "Thumbs up" : "Thumbs down";
  const studioUrl = `${appOrigin()}/studio?script=${args.scriptId}`;

  const text = [
    `AI Coach script feedback: ${ratingLabel}`,
    "",
    `Script: ${args.scriptTitle}`,
    `Hook: ${args.scriptHook}`,
    `Studio: ${studioUrl}`,
    args.reasonLabel ? `Reason: ${args.reasonLabel}` : null,
    args.note ? `Note: ${args.note}` : null,
    "",
    "---",
    `From: ${displayName}`,
    `Email: ${args.userEmail?.trim() || "not set"}`,
    `User ID: ${args.userId}`,
    `Script ID: ${args.scriptId}`,
  ]
    .filter((line) => line != null)
    .join("\n");

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
      <h2 style="margin: 0 0 16px;">AI Coach script feedback: ${escapeHtml(ratingLabel)}</h2>
      <p style="margin: 0 0 8px;"><strong>Script:</strong> ${escapeHtml(args.scriptTitle)}</p>
      <p style="margin: 0 0 8px;"><strong>Hook:</strong> ${escapeHtml(args.scriptHook.slice(0, 280))}</p>
      <p style="margin: 0 0 8px;"><a href="${studioUrl}">Open in Studio</a></p>
      ${
        args.reasonLabel
          ? `<p style="margin: 0 0 8px;"><strong>Reason:</strong> ${escapeHtml(args.reasonLabel)}</p>`
          : ""
      }
      ${
        args.note
          ? `<p style="margin: 0 0 16px; white-space: pre-wrap; line-height: 1.6;">${escapeHtml(args.note)}</p>`
          : ""
      }
      <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 16px 0;" />
      <p style="margin: 0; line-height: 1.6; color: #4b5563; font-size: 14px;">
        From: ${escapeHtml(displayName)}<br />
        Email: ${escapeHtml(args.userEmail?.trim() || "not set")}<br />
        User ID: ${args.userId}<br />
        Script ID: ${args.scriptId}
      </p>
    </div>
  `;

  const result = await getResend().emails.send({
    from: "SpyReels <noah.perry@mail.spyreels.ai>",
    to: FEATURE_REQUEST_INBOX,
    replyTo,
    subject: `${ratingLabel}: ${args.scriptTitle.slice(0, 80)}`,
    text,
    html,
    tags: [{ name: "template", value: "coach_script_feedback" }],
  });

  if (result.error) {
    throw new Error(result.error.message);
  }
}

/**
 * Help chat "Talk to a person" request → help inbox (Figma page 21).
 * Reply-to is the person, so the team can answer straight from the inbox.
 */
export async function sendHelpRequestEmail(args: {
  inbox: string;
  requestId: string;
  appended: boolean;
  person: { userId: number | null; name: string | null; planName: string | null };
  email: string;
  phone: string | null;
  message: string;
  transcript: Array<{ role: "user" | "assistant"; content: string }> | null;
}): Promise<void> {
  const who = args.person.name?.trim() || (args.person.userId ? "SpyReels user" : "Website visitor");
  const subject = `${args.appended ? "More details for" : "Help request"} ${args.requestId}: ${args.message.replace(/\s+/g, " ").slice(0, 70)}`;
  const chatLines = (args.transcript ?? []).slice(-30).map(m => `${m.role === "user" ? who : "SpyReels AI"}: ${m.content}`);
  const text = [
    `${args.appended ? "More details for" : "New help request"} ${args.requestId}`,
    "",
    `From: ${who}${args.person.planName ? ` (${args.person.planName} plan)` : ""}`,
    `Email: ${args.email}`,
    `Phone: ${args.phone ?? "not given"}`,
    args.person.userId ? `User ID: ${args.person.userId}` : "Not signed in",
    "",
    "Message:",
    args.message,
    ...(chatLines.length ? ["", "--- Chat with SpyReels AI ---", ...chatLines] : []),
  ].join("\n");
  const html = `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 640px; margin: 0 auto; color: #111827;">
      <h2 style="margin: 0 0 12px;">${escapeHtml(args.appended ? "More details for" : "New help request")} ${escapeHtml(args.requestId)}</h2>
      <p style="margin: 0 0 16px; line-height: 1.7;">
        <strong>${escapeHtml(who)}</strong>${args.person.planName ? ` · ${escapeHtml(args.person.planName)} plan` : ""}<br />
        Phone: ${args.phone ? `<a href="tel:${escapeHtml(args.phone)}">${escapeHtml(args.phone)}</a>` : "not given"}<br />
        Email: <a href="mailto:${escapeHtml(args.email)}">${escapeHtml(args.email)}</a><br />
        ${args.person.userId ? `User ID: ${args.person.userId}` : "Not signed in"}
      </p>
      <p style="margin: 0 0 6px;"><strong>Message</strong></p>
      <p style="margin: 0 0 16px; white-space: pre-wrap; line-height: 1.6;">${escapeHtml(args.message)}</p>
      ${
        chatLines.length
          ? `<hr style="border: none; border-top: 1px solid #e5e7eb; margin: 16px 0;" /><p style="margin: 0 0 6px;"><strong>Chat with SpyReels AI</strong></p><p style="margin: 0; white-space: pre-wrap; line-height: 1.6; color: #4b5563; font-size: 14px;">${escapeHtml(chatLines.join("\n"))}</p>`
          : ""
      }
      <p style="margin: 16px 0 0; color: #6b7280; font-size: 13px;">Reply to this email to answer them directly.</p>
    </div>
  `;
  const result = await getResend().emails.send({
    from: "SpyReels Support <noah.perry@mail.spyreels.ai>",
    to: args.inbox,
    replyTo: args.email,
    subject,
    text,
    html,
    tags: [{ name: "template", value: "help_request" }],
  });
  if (result.error) throw new Error(result.error.message);
}
