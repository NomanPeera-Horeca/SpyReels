/**
 * "How SpyReels writes for you" (Figma page 25, WRITES_DIALOG_V2=on).
 *
 * Follows the app theme (light by default) through the design-system tokens,
 * shows the person's real niche, audience and pillars, writes the voice
 * examples for their own topic, and never saves sample text.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTheme } from "@/contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { usePostHog } from "@posthog/react";
import {
  STYLE_LABELS,
  VOICE_LABELS,
  composeWritingDescription,
  voiceExamplesFor,
  type StyleKey,
  type VoiceKey,
} from "@shared/writingProfile";

type Section = "overview" | "voice" | "audience" | "pillars" | "style";

export type WritingProfileData = {
  enabled: true;
  niche: string | null;
  audience: string | null;
  audienceFromOnboarding: boolean;
  pillars: string[];
  pillarsFromOnboarding: boolean;
  description: string | null;
  voice: VoiceKey | null;
  style: StyleKey | null;
};

const NOT_SET = "Not set yet — add it";

export function HowSpyReelsWritesDialogV2({
  open,
  onOpenChange,
  data,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: WritingProfileData;
}) {
  const { resolvedTheme } = useTheme();
  const posthog = usePostHog();
  const trackEvent = (name: string, props: Record<string, unknown>) => posthog?.capture(name, props);
  const utils = trpc.useUtils();
  const [section, setSection] = useState<Section>("overview");
  const [voice, setVoice] = useState<VoiceKey>("direct");
  const [style, setStyle] = useState<StyleKey>("educator");
  const [audience, setAudience] = useState("");
  const [pillars, setPillars] = useState<string[]>([]);
  const [newPillar, setNewPillar] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSection("overview");
    setVoice(data.voice ?? "direct");
    setStyle(data.style ?? "educator");
    setAudience(data.audience ?? "");
    setPillars(data.pillars);
    setNewPillar("");
    setDirty(false);
    trackEvent("writes_dialog_opened", {
      has_niche: Boolean(data.niche),
      has_audience: Boolean(data.audience),
      pillars: data.pillars.length,
    });
  }, [open, data]);

  const examples = useMemo(() => voiceExamplesFor(data.pillars[0] || data.niche), [data.pillars, data.niche]);

  const save = trpc.preferences.updateProfile.useMutation({
    onSuccess: () => {
      void utils.preferences.writingProfile.invalidate();
      void utils.onboarding.getState.invalidate();
      trackEvent("writes_dialog_saved", { voice, style, pillars: pillars.length });
      toast.success("Saved. New scripts will follow this.");
      onOpenChange(false);
    },
    onError: err => toast.error(err.message || "Could not save"),
  });

  const onSave = () => {
    const businessDescription = composeWritingDescription({
      existing: data.description,
      voice,
      style,
      // Onboarding pillars already reach the scripts; only save pillars typed here.
      pillars: data.pillarsFromOnboarding ? [] : pillars,
    });
    const aud = audience.trim();
    save.mutate({
      businessDescription,
      ...(data.audienceFromOnboarding || !aud ? {} : { targetAudience: aud.slice(0, 1000) }),
    });
  };

  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setDirty(true);
  };

  const audienceText = audience.trim() || null;
  const pillarText = pillars.length ? pillars.join(", ") : null;
  const lead = `You create ${VOICE_LABELS[voice].toLowerCase()} videos${
    audienceText ? ` for ${audienceText}` : data.niche ? ` about ${data.niche}` : ""
  }.`;

  const nav: Array<[Section, string, string, string]> = [
    ["overview", "✦", "Overview", "Does this sound right?"],
    ["voice", "🎙", "Your voice", VOICE_LABELS[voice]],
    ["audience", "👥", "Your audience", audienceText ? audienceText.slice(0, 32) : "Not set yet"],
    [
      "pillars",
      "▦",
      "Content pillars",
      pillars.length ? `${pillars.length} ${data.pillarsFromOnboarding ? "from onboarding" : "themes"}` : "Not set yet",
    ],
    ["style", "▶", "Reel style", STYLE_LABELS[style].title],
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-testid="writes-dialog-v2"
        className={cn(
          resolvedTheme === "dark" ? "sr-scope-dark" : "sr-scope-light",
          "wd2 flex h-[min(88vh,760px)] max-w-[min(980px,calc(100%-1rem))] flex-col gap-0 overflow-hidden p-0"
        )}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>How SpyReels writes for you</DialogTitle>
          <DialogDescription>Built from your onboarding answers and your posts.</DialogDescription>
        </DialogHeader>
        <style>{CSS}</style>

        <div className="wd2-head">
          <div>
            <strong>How SpyReels writes for you</strong>
            <div className="wd2-muted">
              Built from your onboarding answers and your posts. Change anything and every new script follows it.
            </div>
          </div>
          <button type="button" aria-label="Close" className="wd2-x" onClick={() => onOpenChange(false)}>
            ×
          </button>
        </div>

        <div className="wd2-layout">
          <nav className="wd2-nav">
            {nav.map(([id, ico, title, sub]) => (
              <button
                key={id}
                type="button"
                className={cn("wd2-step", section === id && "on")}
                onClick={() => setSection(id)}
              >
                <span className="wd2-ico">{ico}</span>
                <span>
                  <strong>{title}</strong>
                  <span>{sub}</span>
                </span>
              </button>
            ))}
          </nav>

          <div className="wd2-main">
            {section === "overview" ? (
              <div>
                <h3>How SpyReels understands you</h3>
                <p className="wd2-lead">{lead}</p>
                <SummaryRow
                  k="Your voice"
                  v={`${VOICE_LABELS[voice]} · e.g. "${examples[voice]}"`}
                  note="Example written for your niche"
                  onEdit={() => setSection("voice")}
                />
                <SummaryRow
                  k="Your audience"
                  v={audienceText}
                  note={data.audienceFromOnboarding ? 'From onboarding · "Who you want to reach"' : undefined}
                  onEdit={() => setSection("audience")}
                />
                <SummaryRow
                  k="Content pillars"
                  v={pillarText}
                  note={data.pillarsFromOnboarding ? 'From onboarding · "What you\'ll create"' : undefined}
                  onEdit={() => setSection("pillars")}
                />
                <SummaryRow k="Reel style" v={STYLE_LABELS[style].title} onEdit={() => setSection("style")} />
                <div className="wd2-actions">
                  <button
                    type="button"
                    className="wd2-btn wd2-primary"
                    onClick={() => {
                      trackEvent("writes_dialog_looks_right", {});
                      if (dirty) onSave();
                      else onOpenChange(false);
                    }}
                  >
                    Looks right
                  </button>
                  <button type="button" className="wd2-btn wd2-ghost" onClick={() => setSection("voice")}>
                    Edit
                  </button>
                </div>
              </div>
            ) : null}

            {section === "voice" ? (
              <div>
                <h3>Your voice</h3>
                <p className="wd2-lead">Which sounds most like you?</p>
                <div className="wd2-grid">
                  {(Object.keys(VOICE_LABELS) as VoiceKey[]).map(key => (
                    <button
                      key={key}
                      type="button"
                      className={cn("wd2-card", voice === key && "on")}
                      onClick={() => change(setVoice)(key)}
                    >
                      <span className="wd2-tag">{VOICE_LABELS[key]}</span>
                      <span className="wd2-quote">“{examples[key]}”</span>
                    </button>
                  ))}
                </div>
                <p className="wd2-note">Examples are written for your niche. Your scripts use your own topics.</p>
              </div>
            ) : null}

            {section === "audience" ? (
              <div>
                <h3>Your audience</h3>
                <p className="wd2-lead">Who every Reel is for, in one sentence.</p>
                {data.audienceFromOnboarding ? (
                  <div className="wd2-card static">
                    <span className="wd2-quote">{audienceText}</span>
                    <span className="wd2-note">From onboarding · "Who you want to reach"</span>
                  </div>
                ) : (
                  <textarea
                    className="wd2-input"
                    value={audience}
                    maxLength={1000}
                    placeholder="e.g. Busy moms who want quick healthy dinners"
                    onChange={e => change(setAudience)(e.target.value)}
                  />
                )}
              </div>
            ) : null}

            {section === "pillars" ? (
              <div>
                <h3>Content pillars</h3>
                <p className="wd2-lead">The themes your Reels keep coming back to.</p>
                {pillars.length === 0 ? <p className="wd2-empty">{NOT_SET}</p> : null}
                <div className="wd2-chips">
                  {pillars.map(p => (
                    <span key={p} className="wd2-chip">
                      {p}
                      {data.pillarsFromOnboarding ? null : (
                        <button
                          type="button"
                          aria-label={`Remove ${p}`}
                          onClick={() => change(setPillars)(pillars.filter(x => x !== p))}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                {data.pillarsFromOnboarding ? (
                  <p className="wd2-note">From onboarding · "What you'll create"</p>
                ) : (
                  <form
                    className="wd2-add"
                    onSubmit={e => {
                      e.preventDefault();
                      const name = newPillar.trim().replace(/[.,]/g, "");
                      if (!name || pillars.includes(name) || pillars.length >= 6) return;
                      change(setPillars)([...pillars, name]);
                      setNewPillar("");
                    }}
                  >
                    <input
                      className="wd2-input"
                      value={newPillar}
                      maxLength={40}
                      placeholder="Add a theme, e.g. Easy meals"
                      onChange={e => setNewPillar(e.target.value)}
                    />
                    <button type="submit" className="wd2-btn wd2-ghost">
                      Add
                    </button>
                  </form>
                )}
              </div>
            ) : null}

            {section === "style" ? (
              <div>
                <h3>Reel style</h3>
                <p className="wd2-lead">Pick the style that feels most natural when you film.</p>
                <div className="wd2-grid">
                  {(Object.keys(STYLE_LABELS) as StyleKey[]).map(key => (
                    <button
                      key={key}
                      type="button"
                      className={cn("wd2-card", style === key && "on")}
                      onClick={() => change(setStyle)(key)}
                    >
                      <span className="wd2-tag">{STYLE_LABELS[key].title}</span>
                      <span className="wd2-quote">{STYLE_LABELS[key].blurb}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="wd2-foot">
          <span className={cn("wd2-muted", dirty && "wd2-dirty")}>{dirty ? "Unsaved changes" : "No changes"}</span>
          <div className="wd2-actions" style={{ margin: 0 }}>
            <button type="button" className="wd2-btn wd2-ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </button>
            <button type="button" className="wd2-btn wd2-primary" disabled={save.isPending || !dirty} onClick={onSave}>
              {save.isPending ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SummaryRow({ k, v, note, onEdit }: { k: string; v: string | null; note?: string; onEdit: () => void }) {
  return (
    <div className="wd2-row">
      <div className="wd2-k">{k}</div>
      <div className="wd2-v">
        {v ? <span>{v}</span> : <span className="wd2-empty">{NOT_SET}</span>}
        {note ? <span className="wd2-note">{note}</span> : null}
      </div>
      <button type="button" className="wd2-link" onClick={onEdit}>
        {v ? "Edit" : "Add"}
      </button>
    </div>
  );
}

const CSS = `
.wd2 { border:1px solid var(--sr-color-border-default); background:var(--sr-color-surface-default); color:var(--sr-color-text-primary); }
.wd2 h3 { font-size:20px; font-weight:700; margin-bottom:6px; }
.wd2-head { display:flex; justify-content:space-between; gap:12px; padding:18px 24px; border-bottom:1px solid var(--sr-color-border-subtle); }
.wd2-head strong { font-size:18px; }
.wd2-muted { color:var(--sr-color-text-tertiary); font-size:13px; margin-top:2px; }
.wd2-dirty { color:var(--sr-color-text-brand); font-weight:600; }
.wd2-x { border:0; background:transparent; color:var(--sr-color-text-tertiary); font-size:24px; line-height:1; cursor:pointer; }
.wd2-layout { display:grid; grid-template-columns:240px 1fr; flex:1; min-height:0; }
.wd2-nav { border-right:1px solid var(--sr-color-border-subtle); padding:12px; overflow:auto; background:var(--sr-color-surface-subtle); }
.wd2-step { width:100%; display:flex; gap:10px; text-align:left; border:0; background:transparent; color:var(--sr-color-text-primary); border-radius:10px; padding:10px 12px; margin-bottom:4px; cursor:pointer; }
.wd2-step:hover { background:var(--sr-color-surface-hover); }
.wd2-step.on { background:var(--sr-color-brand-surface-selected); }
.wd2-step strong { display:block; font-size:14px; }
.wd2-step span span { display:block; font-size:12px; color:var(--sr-color-text-tertiary); margin-top:2px; }
.wd2-ico { width:20px; flex-shrink:0; }
.wd2-main { overflow:auto; padding:22px 28px; }
.wd2-lead { color:var(--sr-color-text-secondary); margin-bottom:16px; line-height:1.5; }
.wd2-row { display:grid; grid-template-columns:130px 1fr auto; gap:12px; align-items:start; padding:14px 16px; border:1px solid var(--sr-color-border-subtle); border-radius:12px; margin-bottom:10px; background:var(--sr-color-surface-raised); }
.wd2-k { font-size:13px; font-weight:600; color:var(--sr-color-text-tertiary); }
.wd2-v { display:flex; flex-direction:column; gap:4px; font-size:14px; min-width:0; overflow-wrap:anywhere; }
.wd2-note { font-size:12px; color:var(--sr-color-text-tertiary); }
.wd2-empty { color:var(--sr-color-text-tertiary); font-style:italic; }
.wd2-link { border:0; background:transparent; color:var(--sr-color-text-brand); font-weight:600; font-size:13px; cursor:pointer; }
.wd2-actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:16px; }
.wd2-btn { border-radius:10px; font-weight:600; font-size:14px; padding:10px 16px; cursor:pointer; border:1px solid transparent; }
.wd2-btn:disabled { opacity:.5; cursor:default; }
.wd2-primary { background:var(--sr-color-action-primary); color:var(--sr-color-text-on-brand); }
.wd2-ghost { background:transparent; color:var(--sr-color-text-primary); border-color:var(--sr-color-border-default); }
.wd2-grid { display:grid; gap:10px; }
.wd2-card { display:flex; flex-direction:column; gap:6px; text-align:left; width:100%; border:1px solid var(--sr-color-border-default); background:var(--sr-color-surface-raised); color:var(--sr-color-text-primary); border-radius:12px; padding:14px; cursor:pointer; }
.wd2-card.static { cursor:default; }
.wd2-card.on { border-color:var(--sr-color-action-primary); background:var(--sr-color-brand-surface-subtle); }
.wd2-tag { font-size:13px; font-weight:700; color:var(--sr-color-text-brand); }
.wd2-quote { font-size:14px; line-height:1.45; }
.wd2-input { width:100%; min-height:44px; border-radius:10px; border:1px solid var(--sr-color-border-control); background:var(--sr-color-surface-default); color:var(--sr-color-text-primary); padding:10px 12px; font-size:14px; }
textarea.wd2-input { min-height:96px; }
.wd2-chips { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px; }
.wd2-chip { display:inline-flex; align-items:center; gap:6px; border-radius:999px; background:var(--sr-color-brand-surface-subtle); color:var(--sr-color-text-primary); padding:6px 12px; font-size:13px; font-weight:600; }
.wd2-chip button { border:0; background:transparent; color:var(--sr-color-text-tertiary); cursor:pointer; }
.wd2-add { display:flex; gap:8px; }
.wd2-foot { display:flex; justify-content:space-between; align-items:center; gap:10px; padding:12px 24px; border-top:1px solid var(--sr-color-border-subtle); }
@media (max-width:820px) {
  .wd2-layout { grid-template-columns:1fr; grid-template-rows:auto 1fr; }
  .wd2-nav { display:flex; gap:4px; overflow-x:auto; border-right:0; border-bottom:1px solid var(--sr-color-border-subtle); padding:8px; }
  .wd2-step { width:auto; flex-shrink:0; margin:0; }
  .wd2-step span span { display:none; }
  .wd2-main { padding:16px; }
  .wd2-head { padding:14px 16px; }
  .wd2-row { grid-template-columns:1fr auto; }
  .wd2-k { grid-column:1 / -1; }
  .wd2-foot { padding:12px 16px; }
}
`;
