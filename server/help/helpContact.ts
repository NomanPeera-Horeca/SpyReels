/**
 * Help chat → "Talk to a person" (Figma page 21, approved 2026-12-02).
 *
 * Validates email + phone (any country, libphonenumber), stops repeats and
 * spam, then emails the request to HELP_INBOX (default hello@spyreels.ai,
 * reply goes straight to the person) and pings the owner on Telegram.
 */
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

export const HELP_INBOX_DEFAULT = "hello@spyreels.ai";
export const VISITOR_REQUESTS_PER_DAY = 3;
const DUPLICATE_WINDOW_MS = 15 * 60_000;
export const HELP_MESSAGE_MAX = 2000;

export type ContactInput = {
  email: string;
  phone: string | null;
  phoneCountry: string | null;
  message: string;
  transcript: Array<{ role: "user" | "assistant"; content: string }> | null;
  appendTo: string | null;
  /** They chose "Send as a new request" after the repeat warning. */
  forceNew?: boolean;
};

export type ContactPerson = { userId: number | null; name: string | null; planName: string | null };

export type ContactResult =
  | { ok: true; requestId: string; appended: boolean }
  | { ok: false; reason: "invalid_email" | "invalid_phone" | "phone_required" | "empty_message" | "too_many" | "send_failed"; message: string }
  | { ok: false; reason: "duplicate"; message: string; requestId: string };

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

/** Phone in international form (+919876543210), or null when it is not a valid number. Pure. */
export function normalizePhone(raw: string, country: string | null): string | null {
  const v = raw.trim();
  if (!v) return null;
  const parsed = parsePhoneNumberFromString(v, (country?.toUpperCase() || undefined) as CountryCode | undefined);
  return parsed && parsed.isValid() ? parsed.number : null;
}

/** Short request number like "#284113". Pure apart from randomness. */
export function newRequestId(rand = Math.random): string {
  return `#${100000 + Math.floor(rand() * 900000)}`;
}

/* ---------- repeats and spam ---------- */

const recent = new Map<string, { at: number; requestId: string; fingerprint: string }>();
const visitorCounts = new Map<string, { day: string; n: number }>();

export function resetHelpContactForTests(): void {
  recent.clear();
  visitorCounts.clear();
}

function fingerprint(message: string): string {
  return message.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 300);
}

/** Same person sent nearly the same message in the last 15 minutes. */
export function findDuplicate(email: string, message: string, now = Date.now()): string | null {
  const hit = recent.get(email.trim().toLowerCase());
  if (!hit || now - hit.at > DUPLICATE_WINDOW_MS) return null;
  return hit.fingerprint === fingerprint(message) ? hit.requestId : null;
}

function rememberRequest(email: string, message: string, requestId: string, now = Date.now()): void {
  recent.set(email.trim().toLowerCase(), { at: now, requestId, fingerprint: fingerprint(message) });
  if (recent.size > 20_000) recent.delete(recent.keys().next().value as string);
}

export function takeVisitorRequest(ip: string, now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  const cur = visitorCounts.get(ip);
  const n = cur && cur.day === day ? cur.n : 0;
  if (n >= VISITOR_REQUESTS_PER_DAY) return false;
  visitorCounts.set(ip, { day, n: n + 1 });
  return true;
}

/* ---------- message bodies ---------- */

export function telegramText(args: { requestId: string; appended: boolean; person: ContactPerson; email: string; phone: string | null; message: string }): string {
  const who = args.person.name ? `${args.person.name}${args.person.planName ? ` · ${args.person.planName} plan` : ""}` : args.person.userId ? "Signed-in user" : "Website visitor";
  return [
    `${args.appended ? "➕ More details for" : "🆘 New help request"} ${args.requestId}`,
    who,
    args.phone ? `📞 ${args.phone}` : "📞 no phone given",
    `✉️ ${args.email}`,
    `"${args.message.slice(0, 500)}"`,
    "Full chat is in the email to the help inbox.",
  ].join("\n");
}

export async function submitHelpRequest(args: {
  input: ContactInput;
  person: ContactPerson;
  ip: string;
  phoneRequired: boolean;
  deps?: {
    sendEmail?: (p: { requestId: string; appended: boolean; person: ContactPerson; email: string; phone: string | null; message: string; transcript: ContactInput["transcript"] }) => Promise<void>;
    notifyOwner?: (text: string) => Promise<void>;
  };
}): Promise<ContactResult> {
  const { input, person } = args;
  const email = input.email.trim();
  const message = input.message.trim().slice(0, HELP_MESSAGE_MAX);
  if (!isValidEmail(email)) return { ok: false, reason: "invalid_email", message: "Check your email. It looks incomplete." };
  if (!message) return { ok: false, reason: "empty_message", message: "Tell us what you need help with." };
  let phone: string | null = null;
  if (input.phone && input.phone.trim()) {
    phone = normalizePhone(input.phone, input.phoneCountry);
    if (!phone) return { ok: false, reason: "invalid_phone", message: "That phone number doesn't look right for the selected country." };
  } else if (args.phoneRequired) {
    return { ok: false, reason: "phone_required", message: "Add a phone number so the team can call you." };
  }

  const appended = Boolean(input.appendTo && /^#\d{6}$/.test(input.appendTo));
  if (!appended && !input.forceNew) {
    const dup = findDuplicate(email, message);
    if (dup) return { ok: false, reason: "duplicate", message: `You sent request ${dup} a few minutes ago. The team has it.`, requestId: dup };
  }
  if (person.userId === null && !takeVisitorRequest(args.ip)) {
    return { ok: false, reason: "too_many", message: `You've sent ${VISITOR_REQUESTS_PER_DAY} requests today. The team will reply to them soon. For anything else, email ${HELP_INBOX_DEFAULT}.` };
  }

  const requestId = appended ? (input.appendTo as string) : newRequestId();
  const sendEmail =
    args.deps?.sendEmail ??
    (async p => {
      const { sendHelpRequestEmail } = await import("../utils/email");
      await sendHelpRequestEmail({ ...p, inbox: process.env.HELP_INBOX?.trim() || HELP_INBOX_DEFAULT });
    });
  const notifyOwner =
    args.deps?.notifyOwner ??
    (async (text: string) => {
      const { notifyOwnerViaTelegram } = await import("../telegramBot");
      await notifyOwnerViaTelegram(text);
    });

  try {
    await sendEmail({ requestId, appended, person, email, phone, message, transcript: input.transcript });
  } catch (err) {
    console.error("[help] request email failed", err instanceof Error ? err.message : err);
    return { ok: false, reason: "send_failed", message: `Couldn't send. Check your internet and try again, or email ${HELP_INBOX_DEFAULT}.` };
  }
  // Telegram is a heads-up only; the email is the record.
  await notifyOwner(telegramText({ requestId, appended, person, email, phone, message })).catch(() => {});
  if (!appended) rememberRequest(email, message, requestId);
  return { ok: true, requestId, appended };
}
