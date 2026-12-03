"use client";

/**
 * SpyReels Support help chat on the public site (blog posts, finders, free
 * tools). Same screens and behaviour as the app's chat (Figma page 21,
 * approved 2026-12-02), dark styling to match these pages. Talks to the same
 * help.* API; shown only when HELP_CHAT_MODE allows it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AsYouType, type CountryCode } from "libphonenumber-js";
import {
  historyForServer,
  isEarlierVisit,
  loadHelpChat,
  newMessageId,
  saveHelpChat,
  type HelpAction,
  type HelpChatMessage,
} from "../../../shared/help/helpChatStore";
import { COMMON_COUNTRIES, allPhoneCountries, browserPhoneCountry, flagOf, searchPhoneCountries } from "../../../shared/help/phoneCountries";
import { applyPhoneTyping, phoneProblem, type PhoneValue } from "../../../shared/help/phoneRules";
import { trpcMutate, trpcQuery } from "../../lib/trpcBrowser";
import { resolvePublicAppOrigin } from "../../lib/appOrigin";
import { captureHelpChatEvent, publicWebDistinctId } from "../../lib/trackPublicWeb";
import styles from "./PublicHelpChat.module.css";

const MARK = "/favicon-192.png";
const MESSAGE_MAX = 2000;
const TALK: HelpAction = { key: "talk_to_person", label: "Talk to a person", href: "#talk-to-a-person" };

type Status = { enabled: boolean; signedIn: boolean; phoneRequired: boolean; email: string | null };
type AskResult = { limited: boolean; limit: number; answerId: string; text: string; actions: HelpAction[]; suggestPerson: boolean };
type ContactResult =
  | { ok: true; requestId: string; appended: boolean }
  | { ok: false; reason: string; message: string; requestId?: string };

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** Where an action card goes from the public site. In-app pages live on the app host. */
function actionUrl(href: string): string {
  if (href.startsWith("/?")) return href; // sign-up / log-in on this site
  const app = resolvePublicAppOrigin({ hostname: window.location.hostname }).replace(/\/$/, "");
  const here = window.location.origin.replace(/\/$/, "");
  return app === here ? href : `${app}${href}`;
}

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export default function PublicHelpChat() {
  const [status, setStatus] = useState<Status | null>(null);
  const narrow = useNarrow();
  const [fullscreen, setFullscreen] = useState(false);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "contact" | "sent">("chat");
  const [messages, setMessages] = useState<HelpChatMessage[]>([]);
  const [earlier, setEarlier] = useState(false);
  const [typing, setTyping] = useState(false);
  const [online, setOnline] = useState(true);
  const loaded = useRef(false);

  useEffect(() => {
    trpcQuery<Status>("help.status")
      .then(setStatus)
      .catch(() => setStatus(null));
    const restored = loadHelpChat();
    if (restored) {
      setMessages(restored.messages);
      setEarlier(isEarlierVisit(restored.savedAt, Date.now()));
    }
    loaded.current = true;
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    const fs = () => setFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    document.addEventListener("fullscreenchange", fs);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      document.removeEventListener("fullscreenchange", fs);
    };
  }, []);

  useEffect(() => {
    if (loaded.current) saveHelpChat(messages);
  }, [messages]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const signedIn = Boolean(status?.signedIn);

  const sendToServer = useCallback(async (all: HelpChatMessage[]) => {
    setTyping(true);
    try {
      const res = await trpcMutate<AskResult>("help.ask", {
        messages: historyForServer(all),
        page: window.location.pathname.slice(0, 200),
        visitorId: publicWebDistinctId(),
      });
      if (res.limited) {
        setMessages(m => [...m, { id: newMessageId(), role: "assistant", content: `You’ve reached today’s ${res.limit} questions. More tomorrow. Need something urgent?`, actions: [TALK], note: true }]);
        return;
      }
      const actions = [...res.actions];
      if (res.suggestPerson && !actions.some(a => a.key === "talk_to_person")) actions.push(TALK);
      setMessages(m => [...m, { id: res.answerId, role: "assistant", content: res.text, actions: actions.slice(0, 2) }]);
    } catch {
      setMessages(m => [...m, { id: newMessageId(), role: "assistant", content: "I’m having trouble answering right now. You can still reach the team directly.", actions: [TALK], note: true }]);
    } finally {
      setTyping(false);
    }
  }, []);

  const sendQuestion = useCallback(
    (text: string) => {
      const content = text.trim().slice(0, MESSAGE_MAX);
      if (!content || typing) return;
      captureHelpChatEvent("help_chat_question", { signed_in: signedIn, page: window.location.pathname });
      if (!navigator.onLine) {
        setMessages(m => [...m, { id: newMessageId(), role: "user", content, status: "waiting" }]);
        return;
      }
      const next = [...messages, { id: newMessageId(), role: "user" as const, content }];
      setMessages(next);
      void sendToServer(next);
    },
    [messages, sendToServer, signedIn, typing]
  );

  // Back online: send what was waiting.
  useEffect(() => {
    if (!online || typing) return;
    if (!messages.some(m => m.status === "waiting")) return;
    const next = messages.map(m => (m.status === "waiting" ? { ...m, status: undefined } : m));
    setMessages(next);
    void sendToServer(next);
  }, [online, messages, sendToServer, typing]);

  const lastQuestion = useMemo(() => [...messages].reverse().find(m => m.role === "user")?.content ?? "", [messages]);
  const lastAnswerId = useMemo(() => [...messages].reverse().find(m => m.role === "assistant" && !m.note)?.id ?? null, [messages]);

  const runAction = (a: HelpAction) => {
    captureHelpChatEvent("help_chat_action_clicked", { action: a.key });
    if (a.key === "talk_to_person") {
      setView("contact");
      return;
    }
    // Same tab, like the app. The chat is kept, so it is there on the next page.
    window.location.href = actionUrl(a.href);
  };

  if (!status?.enabled || fullscreen) return null;

  return (
    <>
      {open ? (
        <section className={cx(styles.panel, narrow && styles.panelFull)} role="dialog" aria-label="SpyReels Support">
          <header className={styles.header}>
            <img src={MARK} alt="" className={styles.headerMark} />
            <div className={styles.headerText}>
              <p className={styles.title}>SpyReels Support</p>
              <p className={styles.subtitle}>AI assistant · Answers instantly</p>
            </div>
            {view === "chat" ? (
              <button type="button" className={styles.linkButton} onClick={() => setView("contact")}>
                Talk to a person
              </button>
            ) : null}
            <button type="button" aria-label="Close help" className={styles.iconButton} onClick={() => setOpen(false)}>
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
                captureHelpChatEvent("$ai_metric", { $ai_trace_id: id, $ai_metric_name: "helpful", $ai_metric_value: good ? 1 : 0 });
                captureHelpChatEvent("help_chat_feedback", { good, message_id: id, $ai_trace_id: id });
              }}
            />
          ) : (
            <ContactView
              done={view === "sent"}
              defaultEmail={status.email ?? ""}
              phoneRequired={status.phoneRequired}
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
            if (!open) captureHelpChatEvent("help_chat_opened", { signed_in: signedIn, page: window.location.pathname });
            setOpen(o => !o);
          }}
          aria-label={open ? "Close help" : "Help"}
          data-testid="help-chat-button"
          className={styles.launcher}
        >
          {open ? (
            <span className={styles.launcherClose}>✕</span>
          ) : (
            <>
              <span className={styles.launcherMark}>
                <img src={MARK} alt="" />
              </span>
              Help
            </>
          )}
        </button>
      ) : null}
    </>
  );
}

function AiLabel() {
  return (
    <p className={styles.aiLabel}>
      <img src={MARK} alt="" />
      SpyReels AI
    </p>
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
    if (inputRef.current) inputRef.current.style.height = "auto";
  };

  return (
    <>
      <div
        ref={scrollRef}
        onScroll={e => {
          const el = e.currentTarget;
          setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight > 160);
        }}
        className={styles.messages}
        aria-live="polite"
      >
        {!props.online ? <p className={styles.bannerWarn}>You’re offline. Your message will send when you’re back online.</p> : null}
        {props.earlier && props.messages.length > 0 ? (
          <p className={styles.divider}>
            Earlier today ·{" "}
            <button type="button" className={styles.inlineLink} onClick={props.onNewChat}>
              Start a new chat
            </button>
          </p>
        ) : null}
        {props.messages.length === 0 ? (
          <div className={styles.stack}>
            <AiLabel />
            <p className={styles.aiText}>
              Hi! I’m the SpyReels assistant. Ask me anything: how a feature works{props.signedIn ? ", your plan" : ", pricing"}, or ideas for your next video.
            </p>
            <div className={styles.chips}>
              {suggestions.map(s => (
                <button key={s} type="button" onClick={() => props.onAsk(s)} className={styles.chip}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {props.messages.map(m =>
          m.role === "user" ? (
            <div key={m.id} className={styles.userRow}>
              <p className={styles.userBubble}>{m.content}</p>
              {m.status === "waiting" ? <span className={styles.muted}>Waiting to send…</span> : null}
            </div>
          ) : m.note && !m.actions?.length ? (
            <p key={m.id} className={styles.noteOk}>
              {m.content}
            </p>
          ) : (
            <div key={m.id} className={styles.stack}>
              <AiLabel />
              <p className={styles.aiText}>{m.content}</p>
              {m.actions?.map((a, i) => (
                <button key={a.key} type="button" onClick={() => props.onAction(a)} className={cx(styles.actionCard, i === 0 && styles.actionPrimary)}>
                  {a.label}
                  <span aria-hidden className={styles.muted}>
                    →
                  </span>
                </button>
              ))}
              {!m.note ? (
                <div className={styles.feedback}>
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
                      className={cx(styles.thumb, rated[m.id] === good && styles.thumbOn)}
                    >
                      {good ? "👍" : "👎"}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )
        )}
        {props.typing ? <p className={styles.muted}>SpyReels is typing…</p> : null}
        {showJump ? (
          <button type="button" onClick={toBottom} className={styles.jump}>
            ↓ Jump to latest
          </button>
        ) : null}
      </div>
      <form onSubmit={submit} className={styles.composer}>
        <div className={styles.composerBox}>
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
            className={styles.composerInput}
          />
          <button type="submit" aria-label="Send" disabled={!draft.trim() || props.typing} className={styles.send}>
            ↑
          </button>
        </div>
        <p className={styles.finePrint}>
          {props.signedIn ? "AI answers can be wrong. It can see your plan and research history." : "AI answers can be wrong. Need a person? Use “Talk to a person”."}
        </p>
      </form>
    </>
  );
}

function PhoneField(props: { id: string; value: PhoneValue; onChange: (v: PhoneValue) => void; error: string | null }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState<string | null>("Country picked from your location. Tap it to change.");
  const boxRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const all = useMemo(() => allPhoneCountries(), []);
  const current = all.find(c => c.code === props.value.country);
  const common = useMemo(() => all.filter(c => COMMON_COUNTRIES.includes(c.code)), [all]);
  const results = useMemo(() => searchPhoneCountries(query), [query]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const pick = (code: CountryCode) => {
    props.onChange({ country: code, text: props.value.text ? new AsYouType(code).input(props.value.text.replace(/\D/g, "")) : "" });
    setNote(null);
    setOpen(false);
    setQuery("");
  };

  const list = query ? results : [...common, ...all.filter(c => !COMMON_COUNTRIES.includes(c.code))];

  return (
    <div className={styles.phoneWrap} ref={boxRef}>
      <div className={styles.phoneRow}>
        <button
          type="button"
          aria-label={`Country: ${current?.name ?? props.value.country} ${current?.dial ?? ""}. Change country`}
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
          className={cx(styles.countryButton, open && styles.inputFocus)}
        >
          <span aria-hidden>{flagOf(props.value.country)}</span>
          <span>{current?.dial}</span>
          <span aria-hidden className={styles.caret}>
            ▾
          </span>
        </button>
        <input
          id={props.id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="Your number"
          value={props.value.text}
          onChange={e => {
            const { value, switched } = applyPhoneTyping(props.value, e.target.value);
            props.onChange(value);
            if (switched) setNote(`Country changed to ${all.find(c => c.code === value.country)?.name ?? value.country} to match your number.`);
          }}
          aria-invalid={Boolean(props.error)}
          className={cx(styles.input, styles.phoneInput, props.error && styles.inputError)}
        />
      </div>
      {props.error ? <p className={styles.errorText}>{props.error}</p> : note ? <p className={styles.helper}>{note}</p> : null}
      {open ? (
        <div className={styles.countryList} role="listbox">
          <div className={styles.countrySearchWrap}>
            <input ref={searchRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search country or code" aria-label="Search country or code" className={styles.input} />
          </div>
          {!query ? <p className={styles.listHeading}>Common</p> : null}
          {list.map((c, i) => (
            <div key={`${c.code}-${i}`}>
              {!query && i === common.length ? <p className={styles.listHeading}>All countries</p> : null}
              <button type="button" role="option" aria-selected={c.code === props.value.country} onClick={() => pick(c.code)} className={cx(styles.countryOption, c.code === props.value.country && styles.countrySelected)}>
                <span aria-hidden>{c.flag}</span>
                <span className={styles.countryName}>{c.name}</span>
                <span className={styles.muted}>{c.dial}</span>
                {c.code === props.value.country ? <span className={styles.check}>✓</span> : null}
              </button>
            </div>
          ))}
          {query && results.length === 0 ? <p className={styles.helper}>No country matches “{query}”.</p> : null}
        </div>
      ) : null}
    </div>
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
  const [email, setEmail] = useState(props.defaultEmail);
  const [phone, setPhone] = useState<PhoneValue>(() => ({ country: browserPhoneCountry(), text: "" }));
  const [message, setMessage] = useState(props.defaultMessage);
  const [includeChat, setIncludeChat] = useState(true);
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [banner, setBanner] = useState<{ kind: "error" | "warn"; text: string; duplicateId?: string; tooMany?: boolean } | null>(null);
  const [sent, setSent] = useState<{ id: string; phone: boolean } | null>(null);

  const emailErr = touched && !isEmail(email) ? "Check your email. It looks incomplete." : null;
  const phoneErr = touched ? (phone.text.trim() ? phoneProblem(phone) : props.phoneRequired ? "Add a phone number so the team can call you." : null) : null;
  const msgErr = touched && !message.trim() ? "Tell us what you need help with." : null;

  const submit = async (opts: { appendTo?: string; forceNew?: boolean } = {}) => {
    setTouched(true);
    if (!isEmail(email) || !message.trim() || (phone.text.trim() ? phoneProblem(phone) : props.phoneRequired)) return;
    setBanner(null);
    setPending(true);
    try {
      const res = await trpcMutate<ContactResult>("help.contact", {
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
        captureHelpChatEvent("help_contact_submitted", { appended: res.appended, has_phone: Boolean(phone.text.trim()), after_ai_answer: Boolean(props.lastAnswerId), $ai_trace_id: props.lastAnswerId });
        setSent({ id: res.requestId, phone: Boolean(phone.text.trim()) });
        props.onSent();
        return;
      }
      if (res.reason === "duplicate") setBanner({ kind: "warn", text: `${res.message} Want to add more details to it instead?`, duplicateId: res.requestId });
      else if (res.reason === "too_many") setBanner({ kind: "warn", text: res.message, tooMany: true });
      else setBanner({ kind: "error", text: res.message });
    } catch {
      setBanner({ kind: "error", text: "Couldn’t send. Check your internet and try again, or email hello@spyreels.ai." });
    } finally {
      setPending(false);
    }
  };

  if (props.done && sent) {
    return (
      <div className={styles.sent}>
        <span className={styles.sentIcon}>✓</span>
        <p className={styles.formTitle}>Sent to the team</p>
        <p className={styles.formText}>
          {sent.phone ? `We’ll call you or email ${email}` : `We’ll email ${email}`}, usually within 1 business day. Your request number is {sent.id}.
        </p>
        <div className={styles.sentButtons}>
          <button type="button" onClick={props.onBack} className={styles.secondaryButton}>
            Back to chat
          </button>
          <button type="button" onClick={props.onClose} className={styles.primaryButton}>
            Close
          </button>
        </div>
        <p className={styles.helper}>The team will reply by phone or email.</p>
      </div>
    );
  }

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        void submit();
      }}
      className={styles.form}
      noValidate
    >
      <button type="button" onClick={props.onBack} className={styles.backLink}>
        ← Back to chat
      </button>
      <div>
        <p className={styles.formTitle}>Talk to a person</p>
        <p className={styles.formText}>A real person on our team reads every message. We’ll call or email you, usually within 1 business day.</p>
      </div>
      {banner ? (
        <div className={banner.kind === "error" ? styles.bannerError : styles.bannerWarn}>
          <p>{banner.text}</p>
          {banner.duplicateId ? (
            <div className={styles.bannerActions}>
              <button type="button" className={styles.inlineLink} onClick={() => void submit({ appendTo: banner.duplicateId })}>
                Add to request {banner.duplicateId}
              </button>
              <button type="button" className={styles.inlineLink} onClick={() => void submit({ forceNew: true })}>
                Send as a new request
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {banner?.tooMany ? (
        <button type="button" onClick={props.onBack} className={styles.primaryButton}>
          Back to chat
        </button>
      ) : (
        <>
          <label className={styles.field}>
            <span className={styles.label}>Your email</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              aria-invalid={Boolean(emailErr)}
              className={cx(styles.input, emailErr && styles.inputError)}
            />
            {emailErr ? <span className={styles.errorText}>{emailErr}</span> : <span className={styles.helper}>{props.defaultEmail ? "From your account. Reply goes here." : "We’ll only use this to reply to you."}</span>}
          </label>
          <div className={styles.field}>
            <label htmlFor="help-phone" className={styles.label}>
              Phone number{props.phoneRequired ? "" : " (optional)"}
            </label>
            <PhoneField id="help-phone" value={phone} onChange={setPhone} error={phoneErr} />
          </div>
          <label className={styles.field}>
            <span className={styles.label}>What do you need help with?</span>
            <textarea
              value={message}
              maxLength={MESSAGE_MAX}
              onChange={e => {
                setMessage(e.target.value);
                e.currentTarget.style.height = "auto";
                e.currentTarget.style.height = `${Math.min(Math.max(e.currentTarget.scrollHeight, 104), 200)}px`;
              }}
              aria-invalid={Boolean(msgErr)}
              className={cx(styles.input, styles.textarea, msgErr && styles.inputError)}
            />
            {msgErr ? <span className={styles.errorText}>{msgErr}</span> : null}
            <span className={styles.counter}>
              {message.length} / {MESSAGE_MAX}
            </span>
          </label>
          {props.transcript.length > 0 ? (
            <label className={styles.checkRow}>
              <input type="checkbox" checked={includeChat} onChange={e => setIncludeChat(e.target.checked)} />
              Include this chat, so you don’t have to repeat yourself
            </label>
          ) : null}
          <button type="submit" disabled={pending} className={styles.primaryButton}>
            {pending ? "Sending…" : banner?.kind === "error" ? "Try again" : "Send to the team"}
          </button>
          <p className={styles.helper}>Or email us directly: hello@spyreels.ai</p>
        </>
      )}
    </form>
  );
}
