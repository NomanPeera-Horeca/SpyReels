/**
 * Help chat conversation: kept in this browser for 24 hours (Figma page 21,
 * edge case 11), plus small pure helpers the component uses.
 */
export type HelpAction = { key: string; label: string; href: string };
export type HelpChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  actions?: HelpAction[];
  /** user messages only: waiting = offline, will send when back online */
  status?: "waiting" | "failed";
  /** assistant notes like "✓ Opened Creator Research" */
  note?: boolean;
};

const KEY = "spyreels:help_chat";
export const HELP_KEEP_MS = 24 * 60 * 60_000;

export function loadHelpChat(now = Date.now()): { messages: HelpChatMessage[]; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { messages?: HelpChatMessage[]; savedAt?: number };
    if (!Array.isArray(v.messages) || typeof v.savedAt !== "number") return null;
    if (now - v.savedAt > HELP_KEEP_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    return { messages: v.messages, savedAt: v.savedAt };
  } catch {
    return null;
  }
}

export function saveHelpChat(messages: HelpChatMessage[], now = Date.now()): void {
  try {
    if (messages.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify({ messages: messages.slice(-40), savedAt: now }));
  } catch {
    /* private mode */
  }
}

/** What to send to the server: real turns only (no notes, no unsent). Pure. */
export function historyForServer(messages: HelpChatMessage[]): Array<{ role: "user" | "assistant"; content: string }> {
  return messages.filter(m => !m.note && m.status === undefined).map(m => ({ role: m.role, content: m.content })).slice(-16);
}

/** Pages where the Help button stays out of the way. Pure. */
export function helpHiddenOn(pathname: string): boolean {
  const p = pathname.split("?")[0];
  return p === "/onboarding" || p.startsWith("/onboarding/") || p === "/studio" || p.startsWith("/studio/") || p.startsWith("/admin") || p.startsWith("/dev/");
}

export function newMessageId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** "Earlier today" divider: true when the restored chat is from a previous visit. Pure. */
export function isEarlierVisit(savedAt: number | null, openedAt: number): boolean {
  return savedAt !== null && openedAt - savedAt > 10 * 60_000;
}
