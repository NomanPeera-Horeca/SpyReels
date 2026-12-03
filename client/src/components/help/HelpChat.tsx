/**
 * SpyReels Support: the AI help chat (Figma page 21, approved 2026-12-02).
 * Bottom-right "Help" button → chat; "Talk to a person" → short form that
 * emails the team (and pings the owner on Telegram). Off unless
 * HELP_CHAT_MODE allows it for this person.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { usePostHog } from "@posthog/react";
import { trpc } from "@/lib/trpc";
import { isMobileCreateApp } from "@/lib/mobileCreateApp";
import { STUDIO_PREFILL_KEY } from "@shared/studioHeit";
import {
  historyForServer,
  helpHiddenOn,
  isEarlierVisit,
  loadHelpChat,
  newMessageId,
  saveHelpChat,
  type HelpAction,
  type HelpChatMessage,
} from "@shared/help/helpChatStore";
import { PhoneInput, phoneProblem, type PhoneValue } from "./PhoneInput";
import { browserPhoneCountry } from "@shared/help/phoneCountries";

const MARK = "/favicon-192.png";
const MESSAGE_MAX = 2000;

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

function useFullscreen(): boolean {
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const on = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  return fs;
}

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export function HelpChat() {
  const [location, setLocation] = useLocation();
  const posthog = usePostHog();
  const status = trpc.help.status.useQuery(undefined, { staleTime: 5 * 60_000, retry: false });
  const narrow = useNarrow();
  const fullscreen = useFullscreen();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const [view, setView] = useState<"chat" | "contact" | "sent">("chat");
  const restored = useMemo(() => loadHelpChat(), []);
  const [messages, setMessages] = useState<HelpChatMessage[]>(restored?.messages ?? []);
  const [earlier, setEarlier] = useState(() => isEarlierVisit(restored?.savedAt ?? null, Date.now()));
  const [typing, setTyping] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const ask = trpc.help.ask.useMutation();

  useEffect(() => saveHelpChat(messages), [messages]);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const signedIn = Boolean(status.data?.signedIn);

  const sendToServer = useCallback(
    async (all: HelpChatMessage[]) => {
      setTyping(true);
      try {
        const res = await ask.mutateAsync({ messages: historyForServer(all), page: location, visitorId: posthog?.get_distinct_id?.() ?? null });
        if (res.limited) {
          setMessages(m => [...m, { id: newMessageId(), role: "assistant", content: `You’ve reached today’s ${res.limit} questions. More tomorrow. Need something urgent?`, actions: [{ key: "talk_to_person", label: "Talk to a person", href: "#talk-to-a-person" }], note: true }]);
          return;
        }
        const actions: HelpAction[] = [...res.actions];
        if (res.suggestPerson && !actions.some(a => a.key === "talk_to_person")) actions.push({ key: "talk_to_person", label: "Talk to a person", href: "#talk-to-a-person" });
        setMessages(m => [...m, { id: res.answerId, role: "assistant", content: res.text, actions: actions.slice(0, 2) }]);
      } catch {
        setMessages(m => [...m, { id: newMessageId(), role: "assistant", content: "I’m having trouble answering right now. You can still reach the team directly.", actions: [{ key: "talk_to_person", label: "Talk to a person", href: "#talk-to-a-person" }], note: true }]);
      } finally {
        setTyping(false);
      }
    },
    [ask, location, posthog]
  );

  const sendQuestion = useCallback(
    (text: string) => {
      const content = text.trim().slice(0, MESSAGE_MAX);
      if (!content || typing) return;
      posthog?.capture("help_chat_question", { signed_in: signedIn, page: location });
      if (!navigator.onLine) {
        setMessages(m => [...m, { id: newMessageId(), role: "user", content, status: "waiting" }]);
        return;
      }
      const next = [...messages, { id: newMessageId(), role: "user" as const, content }];
      setMessages(next);
      void sendToServer(next);
    },
    [location, messages, posthog, sendToServer, signedIn, typing]
  );

  // Back online: send what was waiting (edge case 13).
  useEffect(() => {
    if (!online || typing) return;
    if (!messages.some(m => m.status === "waiting")) return;
    const next = messages.map(m => (m.status === "waiting" ? { ...m, status: undefined } : m));
    setMessages(next);
    void sendToServer(next);
  }, [online, messages, sendToServer, typing]);

  const lastAnswerId = useMemo(() => [...messages].reverse().find(m => m.role === "assistant" && !m.note)?.id ?? null, [messages]);
  const lastQuestion = useMemo(() => [...messages].reverse().find(m => m.role === "user")?.content ?? "", [messages]);

  const runAction = (a: HelpAction) => {
    posthog?.capture("help_chat_action_clicked", { action: a.key });
    if (a.key === "talk_to_person") {
      setView("contact");
      return;
    }
    if (a.key === "ask_agent" && lastQuestion) {
      try {
        sessionStorage.setItem(STUDIO_PREFILL_KEY, lastQuestion);
      } catch {
        /* ignore */
      }
    }
    if (a.href.startsWith("/?")) {
      window.location.href = a.href; // sign-up / log-in dialogs live on the public page
      return;
    }
    setLocation(a.href);
    setMessages(m => [...m, { id: newMessageId(), role: "assistant", content: `✓ ${a.label.replace(/^Open /, "Opened ")}`, note: true }]);
    if (narrow) {
      setOpen(false);
      setUnread(true);
    }
  };

  if (!status.data?.enabled || helpHiddenOn(location) || fullscreen) return null;

  const bottomOffset = isMobileCreateApp() ? "bottom-20" : "bottom-4";
  const panelClass = narrow
    ? "fixed inset-0 z-[60] flex flex-col bg-background"
    : `fixed ${isMobileCreateApp() ? "bottom-36" : "bottom-20"} right-4 z-[60] flex h-[min(680px,calc(100vh-9rem))] w-[400px] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl`;

  return (
    <>
      {open ? (
        <section className={panelClass} role="dialog" aria-label="SpyReels Support">
          <header className="flex items-center gap-2.5 border-b border-border px-4 py-3">
            <img src={MARK} alt="" className="h-7 w-7" />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold leading-tight text-foreground">SpyReels Support</p>
              <p className="text-[12px] text-muted-foreground">AI assistant · Answers instantly</p>
            </div>
            {view === "chat" ? (
              <button type="button" className="text-[12px] font-semibold text-primary underline underline-offset-2" onClick={() => setView("contact")}>
                Talk to a person
              </button>
            ) : null}
            <button type="button" aria-label="Close help" className="rounded p-1 text-muted-foreground hover:text-foreground" onClick={() => setOpen(false)}>
              ✕
            </button>
          </header>
          {view === "chat" ? (
            <ChatView
              messages={messages}
              typing={typing}
              online={online}
              earlier={earlier}
              signedIn={signedIn}
              onAsk={sendQuestion}
              onAction={runAction}
              onNewChat={() => {
                setMessages([]);
                setEarlier(false);
              }}
              onFeedback={(id, good) => {
                // Linked to the answer's record in PostHog's AI section.
                posthog?.capture("$ai_metric", { $ai_trace_id: id, $ai_metric_name: "helpful", $ai_metric_value: good ? 1 : 0 });
                posthog?.capture("help_chat_feedback", { good, message_id: id, $ai_trace_id: id });
              }}
            />
          ) : (
            <ContactView
              key={view}
              done={view === "sent"}
              defaultEmail={status.data?.email ?? ""}
              phoneRequired={Boolean(status.data?.phoneRequired)}
              defaultMessage={lastQuestion}
              lastAnswerId={lastAnswerId}
              transcript={historyForServer(messages)}
              onBack={() => setView("chat")}
              onSent={() => setView("sent")}
              onClose={() => {
                setOpen(false);
                setView("chat");
              }}
            />
          )}
        </section>
      ) : null}
      {!(open && narrow) ? (
        <button
          type="button"
          onClick={() => {
            setOpen(o => !o);
            setUnread(false);
            if (!open) posthog?.capture("help_chat_opened", { signed_in: signedIn, page: location });
          }}
          aria-label={open ? "Close help" : "Help"}
          data-testid="help-chat-button"
          className={`fixed ${bottomOffset} right-4 z-[60] flex items-center gap-2 rounded-full bg-[#17151c] py-2.5 pl-2.5 pr-4 text-[14px] font-semibold text-white dark:bg-white dark:text-[#17151c] shadow-lg hover:bg-[#2a2731] dark:bg-white dark:text-[#17151c] dark:hover:bg-white/90`}
        >
          {open ? (
            <span className="px-1.5">✕</span>
          ) : (
            <>
              <span className="grid h-6 w-6 place-items-center rounded-full bg-white dark:ring-1 dark:ring-black/10">
                <img src={MARK} alt="" className="h-5 w-5" />
              </span>
              Help
              {unread ? <span className="rounded-full bg-rose-600 px-1.5 text-[11px] leading-5">1</span> : null}
            </>
          )}
        </button>
      ) : null}
    </>
  );
}

function ChatView(props: {
  messages: HelpChatMessage[];
  typing: boolean;
  online: boolean;
  earlier: boolean;
  signedIn: boolean;
  onAsk: (text: string) => void;
  onAction: (a: HelpAction) => void;
  onNewChat: () => void;
  onFeedback: (id: string, good: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [showJump, setShowJump] = useState(false);
  const [rated, setRated] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const toBottom = () => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  useEffect(() => {
    toBottom();
  }, [props.messages.length, props.typing]);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const suggestions = props.signedIn
    ? ["How many researches do I have left?", "How does Remake work?", "Hook ideas for my niche"]
    : ["What does SpyReels do?", "Is there a free plan?", "How do I find viral Reels?"];

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!draft.trim()) return;
    props.onAsk(draft);
    setDraft("");
  };

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={e => {
          const el = e.currentTarget;
          setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > 160);
        }}
        className="relative flex-1 space-y-4 overflow-y-auto px-4 py-4"
        aria-live="polite"
      >
        {!props.online ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">You’re offline. Your message will send when you’re back online.</p>
        ) : null}
        {props.earlier && props.messages.length > 0 ? (
          <p className="text-center text-[11px] text-muted-foreground">
            Earlier today ·{" "}
            <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={props.onNewChat}>
              Start a new chat
            </button>
          </p>
        ) : null}
        {props.messages.length === 0 ? (
          <div className="space-y-3">
            <AiLabel />
            <p className="text-[14px] leading-relaxed text-foreground">
              Hi! I’m the SpyReels assistant. Ask me anything: how a feature works{props.signedIn ? ", your plan" : ", pricing"}, or ideas for your next video.
            </p>
            <div className="flex flex-col items-start gap-1.5">
              {suggestions.map(s => (
                <button key={s} type="button" onClick={() => props.onAsk(s)} className="rounded-full bg-primary/[0.08] px-3 py-1.5 text-left text-[13px] font-medium text-primary hover:bg-primary/[0.14]">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {props.messages.map(m =>
          m.role === "user" ? (
            <div key={m.id} className="flex flex-col items-end gap-0.5">
              <p className="max-w-[78%] whitespace-pre-wrap rounded-2xl bg-primary/[0.08] px-3 py-2 text-[14px] text-foreground">{m.content}</p>
              {m.status === "waiting" ? <span className="text-[11px] text-muted-foreground">Waiting to send…</span> : null}
            </div>
          ) : m.note && !m.actions?.length ? (
            <p key={m.id} className="rounded-lg bg-emerald-50 px-3 py-1.5 text-[12px] font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{m.content}</p>
          ) : (
            <div key={m.id} className="space-y-2">
              <AiLabel />
              <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-foreground">{m.content}</p>
              {m.actions?.map((a, i) => (
                <button
                  key={a.key}
                  type="button"
                  onClick={() => props.onAction(a)}
                  className={`flex w-full items-center justify-between rounded-[10px] border px-3 py-2 text-left text-[13px] font-semibold ${i === 0 ? "border-primary/25 bg-primary/[0.07] text-primary" : "border-border bg-background text-foreground"}`}
                >
                  {a.label}
                  <span aria-hidden className="text-muted-foreground">→</span>
                </button>
              ))}
              {!m.note ? (
                <div className="flex gap-2 text-[13px]">
                  {[true, false].map(good => (
                    <button
                      key={String(good)}
                      type="button"
                      aria-label={good ? "Helpful" : "Not helpful"}
                      disabled={m.id in rated}
                      onClick={() => {
                        setRated(r => ({ ...r, [m.id]: good }));
                        props.onFeedback(m.id, good);
                      }}
                      className={`opacity-60 hover:opacity-100 disabled:cursor-default ${rated[m.id] === good ? "opacity-100" : ""}`}
                    >
                      {good ? "👍" : "👎"}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )
        )}
        {props.typing ? <p className="text-[13px] text-muted-foreground">SpyReels is typing…</p> : null}
        {showJump ? (
          <button type="button" onClick={toBottom} className="sticky bottom-2 left-1/2 mx-auto block -translate-x-0 rounded-full bg-[#17151c] px-3 py-1.5 text-[12px] font-semibold text-white dark:bg-white dark:text-[#17151c] shadow">
            ↓ Jump to latest
          </button>
        ) : null}
      </div>
      <form onSubmit={submit} className="border-t border-border px-3 pb-3 pt-2.5">
        <div className="flex items-end gap-2 rounded-xl border border-border bg-background py-1.5 pl-3 pr-1.5 focus-within:border-primary">
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            maxLength={MESSAGE_MAX}
            onChange={e => {
              setDraft(e.target.value);
              e.currentTarget.style.height = "auto";
              e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 96)}px`;
            }}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ask anything…"
            aria-label="Ask anything"
            className="max-h-24 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-[14px] outline-none"
          />
          <button type="submit" aria-label="Send" disabled={!draft.trim() || props.typing} className="rounded-lg bg-[#17151c] px-2.5 py-1.5 text-[13px] font-semibold text-white dark:bg-white dark:text-[#17151c] disabled:opacity-40">
            ↑
          </button>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          {props.signedIn ? "AI answers can be wrong. It can see your plan and research history." : "AI answers can be wrong. Need a person? Use “Talk to a person”."}
        </p>
      </form>
    </>
  );
}

function AiLabel() {
  return (
    <p className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
      <img src={MARK} alt="" className="h-3.5 w-3.5" />
      SpyReels AI
    </p>
  );
}

function ContactView(props: {
  done: boolean;
  defaultEmail: string;
  phoneRequired: boolean;
  defaultMessage: string;
  lastAnswerId: string | null;
  transcript: Array<{ role: "user" | "assistant"; content: string }>;
  onBack: () => void;
  onSent: () => void;
  onClose: () => void;
}) {
  const posthog = usePostHog();
  const contact = trpc.help.contact.useMutation();
  const [email, setEmail] = useState(props.defaultEmail);
  const [phone, setPhone] = useState<PhoneValue>(() => ({ country: browserPhoneCountry(), text: "" }));
  const [message, setMessage] = useState(props.defaultMessage);
  const [includeChat, setIncludeChat] = useState(true);
  const [touched, setTouched] = useState(false);
  const [banner, setBanner] = useState<{ kind: "error" | "warn"; text: string; duplicateId?: string; tooMany?: boolean } | null>(null);
  const [sent, setSent] = useState<{ id: string; phone: string | null } | null>(null);

  const emailErr = touched && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()) ? "Check your email. It looks incomplete." : null;
  const phoneErr = touched ? (phone.text.trim() ? phoneProblem(phone) : props.phoneRequired ? "Add a phone number so the team can call you." : null) : null;
  const msgErr = touched && !message.trim() ? "Tell us what you need help with." : null;

  const submit = async (opts: { appendTo?: string; forceNew?: boolean } = {}) => {
    setTouched(true);
    if (!isEmail(email) || !message.trim() || (phone.text.trim() ? phoneProblem(phone) : props.phoneRequired)) return;
    setBanner(null);
    try {
      const res = await contact.mutateAsync({
        email,
        phone: phone.text.trim() || null,
        phoneCountry: phone.country,
        message,
        includeChat,
        transcript: includeChat ? props.transcript : null,
        appendTo: opts.appendTo ?? null,
        forceNew: opts.forceNew,
      });
      if (res.ok) {
        posthog?.capture("help_contact_submitted", { appended: res.appended, has_phone: Boolean(phone.text.trim()), after_ai_answer: Boolean(props.lastAnswerId), $ai_trace_id: props.lastAnswerId });
        setSent({ id: res.requestId, phone: phone.text.trim() ? `${phone.text}` : null });
        props.onSent();
        return;
      }
      if (res.reason === "duplicate") setBanner({ kind: "warn", text: `${res.message} Want to add more details to it instead?`, duplicateId: res.requestId });
      else if (res.reason === "too_many") setBanner({ kind: "warn", text: res.message, tooMany: true });
      else setBanner({ kind: "error", text: res.message });
    } catch {
      setBanner({ kind: "error", text: "Couldn’t send. Check your internet and try again, or email hello@spyreels.ai." });
    }
  };

  if (props.done && sent) {
    return (
      <div className="flex flex-1 flex-col items-center gap-3 px-6 pt-12 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-emerald-50 text-xl text-emerald-700 dark:bg-emerald-950/40">✓</span>
        <p className="text-[18px] font-semibold text-foreground">Sent to the team</p>
        <p className="text-[13px] text-muted-foreground">
          {sent.phone ? `We’ll call you or email ${email}` : `We’ll email ${email}`}, usually within 1 business day. Your request number is {sent.id}.
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={props.onBack} className="rounded-[10px] border border-border px-3.5 py-2 text-[13px] font-semibold">
            Back to chat
          </button>
          <button type="button" onClick={props.onClose} className="rounded-[10px] bg-[#17151c] px-3.5 py-2 text-[13px] font-semibold text-white dark:bg-white dark:text-[#17151c]">
            Close
          </button>
        </div>
        <p className="text-[12px] text-muted-foreground">The team will reply by phone or email.</p>
      </div>
    );
  }

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        void submit();
      }}
      className="flex-1 space-y-4 overflow-y-auto px-4 py-4"
      noValidate
    >
      <button type="button" onClick={props.onBack} className="text-[13px] font-semibold text-primary">
        ← Back to chat
      </button>
      <div>
        <p className="text-[18px] font-semibold text-foreground">Talk to a person</p>
        <p className="text-[13px] text-muted-foreground">A real person on our team reads every message. We’ll call or email you, usually within 1 business day.</p>
      </div>
      {banner ? (
        <div className={`space-y-2 rounded-[10px] px-3 py-2.5 text-[12px] font-medium ${banner.kind === "error" ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"}`}>
          <p>{banner.text}</p>
          {banner.duplicateId ? (
            <div className="flex flex-wrap gap-3">
              <button type="button" className="font-semibold underline" onClick={() => void submit({ appendTo: banner.duplicateId })}>
                Add to request {banner.duplicateId}
              </button>
              <button type="button" className="font-semibold underline" onClick={() => void submit({ forceNew: true })}>
                Send as a new request
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {banner?.tooMany ? (
        <button type="button" onClick={props.onBack} className="w-full rounded-[10px] bg-[#17151c] py-2.5 text-[13px] font-semibold text-white dark:bg-white dark:text-[#17151c]">
          Back to chat
        </button>
      ) : (
        <>
          <label className="block space-y-1.5">
            <span className="text-[13px] font-semibold text-foreground">Your email</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              aria-invalid={Boolean(emailErr)}
              className={`w-full rounded-[10px] border bg-background px-3 py-2 text-[13px] outline-none focus:border-primary ${emailErr ? "border-destructive" : "border-border"}`}
            />
            {emailErr ? <span className="block text-[12px] font-medium text-destructive">{emailErr}</span> : <span className="block text-[11px] text-muted-foreground">{props.defaultEmail ? "From your account. Reply goes here." : "We’ll only use this to reply to you."}</span>}
          </label>
          <div className="space-y-1.5">
            <label htmlFor="help-phone" className="text-[13px] font-semibold text-foreground">
              Phone number{props.phoneRequired ? "" : " (optional)"}
            </label>
            <PhoneInput id="help-phone" value={phone} onChange={setPhone} error={phoneErr} autoNote="Country picked from your location. Tap it to change." />
          </div>
          <label className="block space-y-1.5">
            <span className="text-[13px] font-semibold text-foreground">What do you need help with?</span>
            <textarea
              value={message}
              maxLength={MESSAGE_MAX}
              onChange={e => {
                setMessage(e.target.value);
                e.currentTarget.style.height = "auto";
                e.currentTarget.style.height = `${Math.min(Math.max(e.currentTarget.scrollHeight, 104), 200)}px`;
              }}
              aria-invalid={Boolean(msgErr)}
              className={`min-h-[104px] w-full resize-none rounded-[10px] border bg-background px-3 py-2 text-[13px] outline-none focus:border-primary ${msgErr ? "border-destructive" : "border-border"}`}
            />
            {msgErr ? <span className="block text-[12px] font-medium text-destructive">{msgErr}</span> : null}
            <span className="block text-right text-[11px] text-muted-foreground">
              {message.length} / {MESSAGE_MAX}
            </span>
          </label>
          {props.transcript.length > 0 ? (
            <label className="flex items-start gap-2 text-[13px] text-foreground">
              <input type="checkbox" checked={includeChat} onChange={e => setIncludeChat(e.target.checked)} className="mt-0.5" />
              Include this chat, so you don’t have to repeat yourself
            </label>
          ) : null}
          <button type="submit" disabled={contact.isPending} className="w-full rounded-[10px] bg-[#17151c] py-2.5 text-[13px] font-semibold text-white dark:bg-white dark:text-[#17151c] disabled:opacity-60">
            {contact.isPending ? "Sending…" : banner?.kind === "error" ? "Try again" : "Send to the team"}
          </button>
          <p className="text-[12px] text-muted-foreground">Or email us directly: hello@spyreels.ai</p>
        </>
      )}
    </form>
  );
}
