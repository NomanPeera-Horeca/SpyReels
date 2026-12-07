"use client";

import { useEffect, useState } from "react";
import { resolvePublicAppOrigin } from "../lib/appOrigin";
import {
  signupHeadlineForCreator,
  type SignupCreatorPlatform,
} from "../lib/signupCreatorContext";
import type { SimpleSignupContext } from "../lib/openHomepageAuth";
import styles from "./HomepageAuthDialog.module.css";

type AuthMode = "login" | "signup" | "forgot";

const TESTIMONIALS = [
  {
    quote:
      "I used to spend 3 hours a day scrolling trying to find what was trending. Now I open SpyReels, pick a viral outlier, and ship by lunch.",
    name: "Maya Chen",
    meta: "@mayamakes",
    color: "#7c3aed",
    avatarSrc: "/marketing/17d74cf5b9b4.webp",
  },
  {
    quote:
      "Honestly skeptical at first. Two weeks in I remade a Reel that booked a brand deal. Paid for itself many times over.",
    name: "Priya Sharma",
    meta: "@priyacooks",
    color: "#0d9488",
    avatarSrc: "/marketing/f4f2be43966c.webp",
  },
  {
    quote:
      "Pitched a client using spy + remake insights. Closed a retainer the next week. The data tells a story execs actually care about.",
    name: "Rafael Mendes",
    meta: "Senior Strategist, Pivot Co.",
    color: "#2563eb",
    avatarSrc: "/marketing/ceff676b111f.webp",
  },
  {
    quote:
      "Our team finally stopped pitching vague trend decks. We walk in with examples, transcripts, and proof of traction.",
    name: "Jordan Reyes",
    meta: "Head of Social, Northline",
    color: "#db2777",
    avatarSrc: "/marketing/3e709ab99b48.webp",
  },
  {
    quote:
      "The hook breakdowns alone changed how I script. I stopped rambling in the first five seconds.",
    name: "Nina Flores",
    meta: "@ninacuts",
    color: "#ea580c",
    avatarSrc: "/marketing/e1740faf9a91.webp",
  },
  {
    quote:
      "I used to save random videos and forget why they worked. Now every example comes with a reason I can apply on camera.",
    name: "Sofia Lane",
    meta: "@sofiamoves",
    color: "#4f46e5",
    avatarSrc: "/marketing/10be69f1cbcb.webp",
  },
] as const;

const TESTIMONIALS_LOOP = [...TESTIMONIALS, ...TESTIMONIALS];

function googleAuthUrl(returnTo?: string): string {
  const payload = {
    v: 1 as const,
    utm: {},
    returnTo: returnTo && returnTo.startsWith("/") ? returnTo : null,
    firstReferrer: typeof document !== "undefined" ? document.referrer || null : null,
  };
  const state = btoa(JSON.stringify(payload));
  const path = `/api/auth/google?state=${encodeURIComponent(state)}`;
  const origin = resolvePublicAppOrigin({
    hostname: typeof window !== "undefined" ? window.location.hostname : null,
  });
  if (
    typeof window !== "undefined" &&
    origin &&
    origin !== window.location.origin
  ) {
    return `${origin}${path}`;
  }
  return path;
}

function signupAttributionBody() {
  return {
    attribution: {
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      utmTerm: null,
      utmContent: null,
      firstReferrer: typeof document !== "undefined" ? document.referrer || null : null,
    },
  };
}

export type AuthDialogCloseMeta = {
  reason: "x" | "backdrop" | "esc";
};

export function HomepageAuthDialog({
  open,
  onOpenChange,
  defaultMode = "signup",
  returnTo = "/research",
  creatorHandle = null,
  creatorPlatform = null,
  simple = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean, meta?: AuthDialogCloseMeta) => void;
  defaultMode?: Exclude<AuthMode, "forgot">;
  returnTo?: string;
  creatorHandle?: string | null;
  creatorPlatform?: SignupCreatorPlatform | null;
  /** Simpler sign-up box from the finder pages (Figma page 23, "#3"). */
  simple?: SimpleSignupContext | null;
}) {
  const [authMode, setAuthMode] = useState<AuthMode>(defaultMode);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authName, setAuthName] = useState("");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [showEmail, setShowEmail] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAuthMode(defaultMode);
    setAuthError("");
    setShowEmail(false);
  }, [defaultMode, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false, { reason: "esc" });
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onOpenChange, open]);

  if (!open) return null;

  const isForgot = authMode === "forgot";
  const isSignup = authMode === "signup";
  const isLogin = authMode === "login";

  const title = isForgot
    ? "Reset your password"
    : isSignup
      ? signupHeadlineForCreator(creatorHandle, creatorPlatform)
      : "Welcome back";
  const subtitle = isForgot
    ? "Enter your email and we will send a reset link."
    : isSignup
      ? creatorHandle
        ? "Continue with Google for the fastest path, or use email. You will land on that creator right after."
        : "Spy trending creators, preview viral videos, and remake scripts in your voice - all in one place."
      : "Log in to keep spying viral videos and remaking scripts in your voice.";
  const eyebrow = isForgot ? "Password reset" : isSignup ? "Create your free account" : "Welcome back";
  const submitLabel = authLoading
    ? "Please wait..."
    : isForgot
      ? "Send reset link"
      : isLogin
        ? "Log in"
        : "Create account";

  async function handleEmailAuth() {
    setAuthError("");
    setAuthLoading(true);
    try {
      const endpoint = authMode === "login" ? "/api/auth/login" : "/api/auth/register";
      const resolvedName = authName.trim() || authEmail.split("@")[0]?.trim() || "Creator";
      const body =
        authMode === "signup"
          ? {
              email: authEmail,
              password: authPassword,
              name: resolvedName,
              ...signupAttributionBody(),
            }
          : { email: authEmail, password: authPassword };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setAuthError(data.error || "Something went wrong");
      } else {
        const path =
          returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//")
            ? returnTo
            : "/research";
        const productOrigin = resolvePublicAppOrigin({
          hostname: window.location.hostname,
        });
        window.location.href = `${productOrigin}${path}`;
      }
    } catch {
      setAuthError("Network error. Please try again.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleForgotPassword() {
    setAuthError("");
    setAuthLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: authEmail }),
      });
      setAuthError(res.ok ? "Reset link sent! Check your email." : "Email not found.");
    } catch {
      setAuthError("Network error. Please try again.");
    } finally {
      setAuthLoading(false);
    }
  }

  const cleanHandle = creatorHandle?.replace(/^@+/, "").trim() || null;
  if (simple && cleanHandle && !isForgot) {
    return (
      <SimpleAuthSheet
        handle={cleanHandle}
        platform={creatorPlatform}
        simple={simple}
        isSignup={isSignup}
        showEmail={showEmail || isLogin}
        onShowEmail={setShowEmail}
        onMode={(mode) => {
          setAuthError("");
          setAuthMode(mode);
        }}
        onClose={(reason) => onOpenChange(false, { reason })}
        onGoogle={() => {
          window.location.href = googleAuthUrl(returnTo);
        }}
        email={authEmail}
        password={authPassword}
        onEmail={setAuthEmail}
        onPassword={setAuthPassword}
        showPassword={showAuthPassword}
        onTogglePassword={() => setShowAuthPassword((value) => !value)}
        error={authError}
        loading={authLoading}
        onSubmit={() => void handleEmailAuth()}
        onForgot={() => {
          setAuthError("");
          setAuthMode("forgot");
        }}
      />
    );
  }

  return (
    <div
      className={styles.overlay}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onOpenChange(false, { reason: "backdrop" });
        }
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="homepage-auth-title"
      >
        <button
          type="button"
          className={styles.close}
          aria-label="Close"
          onClick={() => onOpenChange(false, { reason: "x" })}
        >
          ×
        </button>

        <div className={styles.formPane}>
          <p className={styles.eyebrow}>{eyebrow}</p>
          <h2 id="homepage-auth-title" className={styles.title}>
            {title}
          </h2>
          <p className={styles.subtitle}>{subtitle}</p>

          {!isForgot ? (
            <>
              <button
                type="button"
                className={`${styles.google} ${styles.googlePrimary}`}
                onClick={() => {
                  window.location.href = googleAuthUrl(returnTo);
                }}
              >
                <img src="https://www.google.com/favicon.ico" alt="" />
                Continue with Google
              </button>
              <div className={styles.divider} aria-hidden="true">
                <span>OR EMAIL</span>
              </div>
            </>
          ) : null}

          {isSignup ? (
            <label className={styles.label}>
              <span>Name (optional)</span>
              <input
                className={styles.input}
                type="text"
                placeholder="Your name"
                value={authName}
                onChange={(event) => setAuthName(event.target.value)}
                autoComplete="name"
              />
            </label>
          ) : null}

          <label className={styles.label}>
            <span>Email</span>
            <input
              className={styles.input}
              type="email"
              placeholder="you@example.com"
              value={authEmail}
              onChange={(event) => setAuthEmail(event.target.value)}
              autoComplete="email"
            />
          </label>

          {!isForgot ? (
            <label className={styles.label}>
              <span>Password</span>
              <div className={styles.passwordWrap}>
                <input
                  type={showAuthPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={authPassword}
                  onChange={(event) => setAuthPassword(event.target.value)}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                />
                <button
                  type="button"
                  className={styles.togglePassword}
                  aria-label={showAuthPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowAuthPassword((value) => !value)}
                >
                  {showAuthPassword ? "Hide" : "Show"}
                </button>
              </div>
            </label>
          ) : null}

          {isLogin ? (
            <div className={styles.forgotRow}>
              <button
                type="button"
                onClick={() => {
                  setAuthError("");
                  setAuthMode("forgot");
                }}
              >
                Forgot password?
              </button>
            </div>
          ) : null}

          {authError ? (
            <p
              className={
                authError.toLowerCase().includes("reset link sent")
                  ? styles.success
                  : styles.error
              }
            >
              {authError}
            </p>
          ) : null}

          <button
            type="button"
            className={styles.submit}
            disabled={authLoading}
            onClick={() => {
              void (isForgot ? handleForgotPassword() : handleEmailAuth());
            }}
          >
            {submitLabel}
          </button>

          <p className={styles.switch}>
            {isForgot ? (
              <button
                type="button"
                onClick={() => {
                  setAuthError("");
                  setAuthMode("login");
                }}
              >
                Back to log in
              </button>
            ) : isSignup ? (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setAuthError("");
                    setAuthMode("login");
                  }}
                >
                  Log in
                </button>
              </>
            ) : (
              <>
                New here?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setAuthError("");
                    setAuthMode("signup");
                  }}
                >
                  Create account
                </button>
              </>
            )}
          </p>
        </div>

        <aside className={styles.proof} aria-label="Creator testimonials">
          <h3 className={styles.proofTitle}>
            Loved by our users <span aria-hidden="true">💜</span>
          </h3>
          <div className={styles.proofScroll}>
            <div className={styles.proofGrid}>
              {TESTIMONIALS_LOOP.map((item, index) => (
                <article className={styles.card} key={`${item.name}-${item.meta}-${index}`}>
                  <div className={styles.stars} aria-label="5 stars">
                    ★★★★★
                  </div>
                  <p className={styles.quote}>{item.quote}</p>
                  <div className={styles.person}>
                    <img
                      className={styles.avatarImg}
                      src={item.avatarSrc}
                      alt=""
                      width={32}
                      height={32}
                      loading="lazy"
                      decoding="async"
                      style={{ background: item.color }}
                    />
                    <div>
                      <strong>{item.name}</strong>
                      <small>{item.meta}</small>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function simpleNoun(platform: SignupCreatorPlatform | null | undefined): string {
  if (platform === "tiktok") return "TikToks";
  if (platform === "youtube") return "Shorts";
  return "Reels";
}

/** Phone: bottom sheet. Tablet and desktop: centered 460px box with a close button. */
function SimpleAuthSheet(props: {
  handle: string;
  platform: SignupCreatorPlatform | null | undefined;
  simple: SimpleSignupContext;
  isSignup: boolean;
  showEmail: boolean;
  onShowEmail: (show: boolean) => void;
  onMode: (mode: "login" | "signup") => void;
  onClose: (reason: AuthDialogCloseMeta["reason"]) => void;
  onGoogle: () => void;
  email: string;
  password: string;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  showPassword: boolean;
  onTogglePassword: () => void;
  error: string;
  loading: boolean;
  onSubmit: () => void;
  onForgot: () => void;
}) {
  const { handle, isSignup, showEmail } = props;
  const noun = simpleNoun(props.platform);
  const title = isSignup ? `See all of @${handle}'s viral ${noun} — free` : "Welcome back";
  const subtitle = isSignup
    ? "Remake any of them in your voice. No credit card."
    : `Log in to see @${handle}'s viral ${noun}.`;

  return (
    <div
      className={`${styles.overlay} ${styles.simpleOverlay}`}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose("backdrop");
      }}
    >
      <div
        className={styles.simpleSheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby="homepage-auth-title"
        data-testid="simple-signup-sheet"
      >
        <span className={styles.simpleGrabber} aria-hidden="true" />
        <button
          type="button"
          className={`${styles.close} ${styles.simpleClose}`}
          aria-label="Close"
          onClick={() => props.onClose("x")}
        >
          ×
        </button>

        <div className={styles.simpleCreator}>
          {props.simple.avatarUrl ? (
            <img className={styles.simpleAvatar} src={props.simple.avatarUrl} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span className={styles.simpleAvatar} aria-hidden="true" />
          )}
          <span>
            <strong>@{handle}</strong>
            {props.simple.foundLabel ? <small>{props.simple.foundLabel}</small> : null}
          </span>
        </div>

        <h2 id="homepage-auth-title" className={styles.simpleTitle}>
          {title}
        </h2>
        <p className={styles.simpleSubtitle}>{subtitle}</p>

        {!showEmail ? (
          <>
            <button type="button" className={styles.simpleGoogle} onClick={props.onGoogle}>
              <span className={styles.simpleGoogleMark}>
                <img src="https://www.google.com/favicon.ico" alt="" />
              </span>
              Continue with Google
            </button>
            <button type="button" className={styles.simpleLink} onClick={() => props.onShowEmail(true)}>
              Use email instead
            </button>
          </>
        ) : (
          <form
            className={styles.simpleForm}
            onSubmit={(event) => {
              event.preventDefault();
              props.onSubmit();
            }}
          >
            <label className={styles.label}>
              <span>Email</span>
              <input
                className={styles.input}
                type="email"
                placeholder="you@example.com"
                value={props.email}
                onChange={(event) => props.onEmail(event.target.value)}
                autoComplete="email"
                autoFocus
              />
            </label>
            <label className={styles.label}>
              <span>Password</span>
              <div className={styles.passwordWrap}>
                <input
                  type={props.showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={props.password}
                  onChange={(event) => props.onPassword(event.target.value)}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                />
                <button
                  type="button"
                  className={styles.togglePassword}
                  aria-label={props.showPassword ? "Hide password" : "Show password"}
                  onClick={props.onTogglePassword}
                >
                  {props.showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </label>
            {!isSignup ? (
              <div className={styles.forgotRow}>
                <button type="button" onClick={props.onForgot}>
                  Forgot password?
                </button>
              </div>
            ) : null}
            {props.error ? <p className={styles.error}>{props.error}</p> : null}
            <button type="submit" className={styles.simpleSubmit} disabled={props.loading}>
              {props.loading ? "Please wait..." : isSignup ? "Create free account" : "Log in"}
            </button>
            <button
              type="button"
              className={styles.simpleLink}
              onClick={() => {
                props.onShowEmail(false);
                if (!isSignup) props.onMode("signup");
              }}
            >
              ← Back to Google sign-in
            </button>
          </form>
        )}

        <p className={styles.simpleSwitch}>
          {isSignup ? (
            <>
              Already have an account?{" "}
              <button type="button" onClick={() => props.onMode("login")}>
                Log in
              </button>
            </>
          ) : (
            <>
              New here?{" "}
              <button type="button" onClick={() => props.onMode("signup")}>
                Create a free account
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
