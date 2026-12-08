/**
 * "How SpyReels writes for you" v3 (Figma page 25, section 28; WRITES_DIALOG_V2=on).
 *
 * Phone: a bottom sheet with a list of four settings; tapping one opens its
 * editor with a back arrow. Tablet and desktop: a two-pane dialog (list left,
 * editor right) with a fixed height. Each setting saves on its own, and every
 * script, remake and coach answer follows it. Light and dark come from the
 * design-system tokens.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertCircle, Check, ChevronLeft, ChevronRight, Sparkles, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useTheme } from "@/contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { usePostHog } from "@posthog/react";
import { STYLE_LABELS, VOICE_LABELS, type StyleKey, type VoiceKey } from "@shared/writingProfile";

type Section = "voice" | "audience" | "pillars" | "style";

export type WritingProfileData = {
  enabled: true;
  niche: string | null;
  audience: string | null;
  audienceFromOnboarding: boolean;
  audienceMax: number;
  pillars: string[];
  maxPillars: number;
  voice: VoiceKey | null;
  style: StyleKey | null;
};

const VOICE_HINTS: Record<VoiceKey, string> = {
  direct: "Short, clear, no fluff.",
  conversational: "Warm, like talking to a friend.",
  bold: "Strong claims, fast pace.",
};

const SECTION_TITLES: Record<Section, { title: string; sub: string; label: string }> = {
  voice: { title: "Voice", sub: "Pick the one that sounds most like you.", label: "Voice" },
  audience: { title: "Audience", sub: "Who every Reel is for, in one sentence.", label: "Audience" },
  pillars: { title: "Content pillars", sub: "The themes your Reels come back to.", label: "Content pillars" },
  style: { title: "Reel style", sub: "How your Reels are built.", label: "Reel style" },
};

const SAVE_ERROR = "Couldn't save. Check your connection and try again.";
const DEFAULT_VOICE: VoiceKey = "direct";
const DEFAULT_STYLE: StyleKey = "educator";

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
  const track = (name: string, props: Record<string, unknown> = {}) => posthog?.capture(name, props);
  const utils = trpc.useUtils();

  /** Desktop shows `section` on the right; the phone shows the list until a row is tapped. */
  const [section, setSection] = useState<Section>("voice");
  const [phoneEditing, setPhoneEditing] = useState(false);
  const [voice, setVoice] = useState<VoiceKey>(data.voice ?? DEFAULT_VOICE);
  const [style, setStyle] = useState<StyleKey>(data.style ?? DEFAULT_STYLE);
  const [audience, setAudience] = useState(data.audience ?? "");
  const [pillars, setPillars] = useState<string[]>(data.pillars);
  const [newPillar, setNewPillar] = useState("");
  const [saveError, setSaveError] = useState(false);
  const openedRef = useRef(false);

  const resetDrafts = () => {
    setVoice(data.voice ?? DEFAULT_VOICE);
    setStyle(data.style ?? DEFAULT_STYLE);
    setAudience(data.audience ?? "");
    setPillars(data.pillars);
    setNewPillar("");
    setSaveError(false);
  };

  useEffect(() => {
    if (!open) {
      openedRef.current = false;
      return;
    }
    if (!openedRef.current) {
      openedRef.current = true;
      setSection("voice");
      setPhoneEditing(false);
      track("writes_dialog_opened", {
        has_niche: Boolean(data.niche),
        has_audience: Boolean(data.audience),
        pillars: data.pillars.length,
        version: 3,
      });
    }
    resetDrafts();
    // Re-sync drafts whenever saved data changes (after a save or refetch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, data]);

  const examples = trpc.preferences.voiceExamples.useQuery(undefined, {
    enabled: open,
    staleTime: 10 * 60_000,
    retry: false,
  });

  const onSaved = (what: Section, extra: Record<string, unknown> = {}) => {
    setSaveError(false);
    void utils.preferences.writingProfile.invalidate();
    if (what === "audience" || what === "pillars") {
      void utils.preferences.voiceExamples.invalidate();
      void utils.onboarding.getState.invalidate();
    }
    track("writes_dialog_saved", { setting: what, version: 3, ...extra });
    toast.success("Saved. Your next script uses this.", { icon: <Check className="size-4" />, position: "top-center" });
    setPhoneEditing(false);
  };
  const onError = () => setSaveError(true);

  const saveVoice = trpc.preferences.saveWritingVoice.useMutation({ onSuccess: () => onSaved("voice", { voice }), onError });
  const saveStyle = trpc.preferences.saveWritingStyle.useMutation({ onSuccess: () => onSaved("style", { style }), onError });
  const saveAudience = trpc.preferences.saveWritingAudience.useMutation({ onSuccess: () => onSaved("audience"), onError });
  const savePillars = trpc.preferences.saveWritingPillars.useMutation({
    onSuccess: () => onSaved("pillars", { pillars: pillars.length }),
    onError,
  });

  const savedVoice = data.voice ?? DEFAULT_VOICE;
  const savedStyle = data.style ?? DEFAULT_STYLE;
  const trimmedAudience = audience.replace(/\s+/g, " ").trim();
  const changed: Record<Section, boolean> = {
    // A first-time pick of the preselected default still counts as a choice.
    voice: voice !== savedVoice || data.voice == null,
    style: style !== savedStyle || data.style == null,
    audience: trimmedAudience.length > 0 && trimmedAudience !== (data.audience ?? "").trim(),
    pillars: pillars.join("\u0001").toLowerCase() !== data.pillars.join("\u0001").toLowerCase(),
  };
  const pending = saveVoice.isPending || saveStyle.isPending || saveAudience.isPending || savePillars.isPending;

  const save = () => {
    setSaveError(false);
    if (section === "voice") saveVoice.mutate({ voice });
    else if (section === "style") saveStyle.mutate({ style });
    else if (section === "audience") saveAudience.mutate({ audience: trimmedAudience });
    else savePillars.mutate({ pillars });
  };

  const openSection = (s: Section) => {
    resetDrafts();
    setSection(s);
    setPhoneEditing(true);
  };

  const pillarSummary = data.pillars.length
    ? data.pillars.slice(0, 2).join(", ") + (data.pillars.length > 2 ? ` +${data.pillars.length - 2}` : "")
    : null;
  const rows: Array<[Section, string | null]> = [
    ["voice", data.voice ? VOICE_LABELS[data.voice] : null],
    ["audience", data.audience],
    ["pillars", pillarSummary],
    ["style", data.style ? STYLE_LABELS[data.style].title : null],
  ];

  const atLimit = pillars.length >= data.maxPillars;
  const addPillar = () => {
    const name = newPillar.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!name || atLimit || pillars.some(p => p.toLowerCase() === name.toLowerCase())) return;
    setPillars([...pillars, name]);
    setNewPillar("");
  };

  const editor = (
    <div className="wd3-editor">
      <div className="wd3-editor-head">
        <button type="button" className="wd3-back" aria-label="Back" onClick={() => { resetDrafts(); setPhoneEditing(false); }}>
          <ChevronLeft className="size-5" />
        </button>
        <div>
          <h3>{SECTION_TITLES[section].title}</h3>
          <p className="wd3-sub">{SECTION_TITLES[section].sub}</p>
        </div>
      </div>

      <div className="wd3-editor-body">
        {section === "voice" ? (
          <VoiceEditor
            value={voice}
            onChange={setVoice}
            loading={examples.isLoading}
            examples={examples.data?.examples ?? null}
            reason={examples.isError ? "unavailable" : examples.data?.reason ?? null}
          />
        ) : null}

        {section === "audience" ? (
          <div>
            <label className="wd3-label" htmlFor="wd3-audience">Your audience</label>
            <textarea
              id="wd3-audience"
              className="wd3-input wd3-textarea"
              value={audience}
              maxLength={data.audienceMax}
              placeholder="e.g. Busy moms who want quick, healthy dinners"
              onChange={e => setAudience(e.target.value)}
            />
            <div className="wd3-hint">
              {audience.length.toLocaleString()} / {data.audienceMax.toLocaleString()}
            </div>
          </div>
        ) : null}

        {section === "pillars" ? (
          <div>
            {pillars.length ? (
              <div className="wd3-chips">
                {pillars.map(p => (
                  <span key={p} className="wd3-chip">
                    <span className="wd3-chip-text">{p}</span>
                    <button type="button" aria-label={`Remove ${p}`} onClick={() => setPillars(pillars.filter(x => x !== p))}>
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="wd3-hint wd3-empty-line">No pillars yet. Add the themes you post about.</p>
            )}
            <label className="wd3-label" htmlFor="wd3-pillar">Add a theme</label>
            <form
              className="wd3-add"
              onSubmit={e => {
                e.preventDefault();
                addPillar();
              }}
            >
              <input
                id="wd3-pillar"
                className="wd3-input"
                value={newPillar}
                maxLength={80}
                disabled={atLimit}
                placeholder={atLimit ? "" : "e.g. Easy meals"}
                onChange={e => setNewPillar(e.target.value)}
              />
              <button type="submit" className="wd3-btn wd3-secondary" disabled={atLimit || !newPillar.trim()}>
                Add
              </button>
            </form>
            <div className="wd3-hint">
              {atLimit
                ? `You have ${data.maxPillars}. Remove one to add another.`
                : `${pillars.length} of ${data.maxPillars} used`}
            </div>
          </div>
        ) : null}

        {section === "style" ? (
          <div className="wd3-options" role="radiogroup" aria-label="Reel style">
            {(Object.keys(STYLE_LABELS) as StyleKey[]).map(key => (
              <Option key={key} selected={style === key} onSelect={() => setStyle(key)} title={STYLE_LABELS[key].title}>
                <span className="wd3-option-hint">{STYLE_LABELS[key].blurb}</span>
              </Option>
            ))}
          </div>
        ) : null}
      </div>

      <div className="wd3-foot">
        {saveError ? (
          <span className="wd3-error" role="alert">
            <AlertCircle className="size-4 shrink-0" />
            {SAVE_ERROR}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          className="wd3-btn wd3-primary wd3-save"
          disabled={pending || (!changed[section] && !saveError)}
          onClick={save}
        >
          {pending ? "Saving…" : saveError ? "Try again" : "Save"}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={e => e.preventDefault()}
        data-testid="writes-dialog-v2"
        className={cn(
          resolvedTheme === "dark" ? "sr-scope-dark" : "sr-scope-light",
          "wd3 flex flex-col gap-0 overflow-hidden p-0 outline-none focus:outline-none",
          "md:h-[min(600px,90vh)] md:max-w-[min(760px,calc(100%-2rem))] md:rounded-2xl",
          // Phone: a bottom sheet that hugs its content.
          "max-md:top-auto max-md:bottom-0 max-md:left-0 max-md:max-h-[92dvh] max-md:max-w-full max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0",
          phoneEditing ? "wd3-phone-editing" : "wd3-phone-list"
        )}
      >
        <style>{CSS}</style>
        <div className="wd3-grabber" aria-hidden />
        <div className="wd3-head">
          <div>
            <DialogTitle className="wd3-title">How SpyReels writes for you</DialogTitle>
            <DialogDescription className="wd3-sub">Every script and remake follows this.</DialogDescription>
          </div>
          <button type="button" aria-label="Close" className="wd3-x" onClick={() => onOpenChange(false)}>
            <X className="size-5" />
          </button>
        </div>

        <div className="wd3-layout">
          <nav className="wd3-list" aria-label="Settings">
            {rows.map(([id, value]) => (
              <button
                key={id}
                type="button"
                className={cn("wd3-row", section === id && "on")}
                aria-current={section === id ? "true" : undefined}
                onClick={() => openSection(id)}
              >
                <span className="wd3-row-text">
                  <span className="wd3-row-label">{SECTION_TITLES[id].label}</span>
                  <span className={cn("wd3-row-value", !value && "empty")}>{value ?? "Not set yet"}</span>
                </span>
                <ChevronRight className="wd3-chev size-4" />
              </button>
            ))}
          </nav>
          {editor}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Option({
  selected,
  onSelect,
  title,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} className={cn("wd3-option", selected && "on")} onClick={onSelect}>
      <span className="wd3-option-text">
        <span className="wd3-option-title">{title}</span>
        {children}
      </span>
      <span className="wd3-radio" aria-hidden />
    </button>
  );
}

function VoiceEditor({
  value,
  onChange,
  loading,
  examples,
  reason,
}: {
  value: VoiceKey;
  onChange: (v: VoiceKey) => void;
  loading: boolean;
  examples: Record<VoiceKey, string> | null;
  reason: "unavailable" | "empty_profile" | null;
}) {
  return (
    <>
      <div className="wd3-options" role="radiogroup" aria-label="Voice">
        {(Object.keys(VOICE_LABELS) as VoiceKey[]).map(key => (
          <Option key={key} selected={value === key} onSelect={() => onChange(key)} title={VOICE_LABELS[key]}>
            <span className="wd3-option-hint">{VOICE_HINTS[key]}</span>
            {loading ? (
              <span className="wd3-skeleton" aria-hidden>
                <span />
                <span />
              </span>
            ) : examples ? (
              <span className="wd3-quote">“{examples[key]}”</span>
            ) : null}
          </Option>
        ))}
      </div>
      <p className="wd3-note">
        <Sparkles className="size-3.5 shrink-0" />
        {loading
          ? "Writing examples for your niche…"
          : examples
            ? "Examples written for your niche. Your scripts use your own topics."
            : reason === "empty_profile"
              ? "Add your audience or pillars and we'll show examples in your niche."
              : "Examples aren't available right now. You can still pick a voice."}
      </p>
    </>
  );
}

const CSS = `
.wd3 { border:1px solid var(--sr-color-border-default); background:var(--sr-color-surface-default); color:var(--sr-color-text-primary); }
.wd3-grabber { display:none; }
.wd3-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; padding:18px 20px 14px; border-bottom:1px solid var(--sr-color-border-subtle); }
.wd3-title { font-size:17px; font-weight:700; line-height:1.3; color:var(--sr-color-text-primary); }
.wd3-sub { font-size:13px; color:var(--sr-color-text-secondary); margin-top:2px; line-height:1.4; }
.wd3-x, .wd3-back { display:inline-flex; align-items:center; justify-content:center; width:44px; height:44px; margin:-10px -10px 0 0; border:0; border-radius:10px; background:transparent; color:var(--sr-color-text-primary); cursor:pointer; flex-shrink:0; }
.wd3-x:hover, .wd3-back:hover { background:var(--sr-color-surface-hover); }
.wd3-layout { display:grid; grid-template-columns:230px minmax(0,1fr); flex:1; min-height:0; }
.wd3-list { padding:8px; overflow:auto; border-right:1px solid var(--sr-color-border-subtle); background:var(--sr-color-surface-subtle); }
.wd3-row { width:100%; min-height:48px; display:flex; align-items:center; gap:8px; text-align:left; border:0; background:transparent; color:var(--sr-color-text-primary); border-radius:10px; padding:9px 10px; margin-bottom:2px; cursor:pointer; }
.wd3-row:hover { background:var(--sr-color-surface-hover); }
.wd3-row.on { background:var(--sr-color-brand-surface-selected); }
.wd3-row-text { display:flex; flex-direction:column; min-width:0; flex:1; }
.wd3-row-label { font-size:12px; color:var(--sr-color-text-tertiary); }
.wd3-row-value { font-size:14px; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.wd3-row-value.empty { color:var(--sr-color-text-tertiary); font-style:italic; font-weight:400; }
.wd3-chev { color:var(--sr-color-text-tertiary); flex-shrink:0; }
.wd3-editor { display:flex; flex-direction:column; min-height:0; min-width:0; }
.wd3-editor-head { display:flex; gap:4px; align-items:flex-start; padding:18px 22px 6px; }
.wd3-editor-head h3 { font-size:17px; font-weight:700; line-height:1.3; }
.wd3-back { display:none; }
.wd3-editor-body { flex:1; min-height:0; overflow:auto; padding:8px 22px 16px; }
.wd3-options { display:grid; gap:8px; }
.wd3-option { display:flex; align-items:center; gap:12px; width:100%; min-height:56px; text-align:left; border:1px solid var(--sr-color-border-subtle); background:var(--sr-color-surface-raised); color:var(--sr-color-text-primary); border-radius:12px; padding:12px 14px; cursor:pointer; }
.wd3-option:hover { border-color:var(--sr-color-border-default); }
.wd3-option.on { border-color:var(--sr-color-action-primary); background:var(--sr-color-brand-surface-subtle); }
.wd3-option-text { display:flex; flex-direction:column; gap:3px; flex:1; min-width:0; }
.wd3-option-title { font-size:14px; font-weight:600; }
.wd3-option-hint { font-size:12px; color:var(--sr-color-text-secondary); }
.wd3-quote { font-size:13.5px; line-height:1.45; overflow-wrap:anywhere; }
.wd3-radio { width:18px; height:18px; border-radius:999px; border:1.5px solid var(--sr-color-border-control); flex-shrink:0; position:relative; }
.wd3-option.on .wd3-radio { border-color:var(--sr-color-action-primary); }
.wd3-option.on .wd3-radio::after { content:""; position:absolute; inset:3px; border-radius:999px; background:var(--sr-color-action-primary); }
.wd3-skeleton { display:flex; flex-direction:column; gap:6px; margin-top:4px; }
.wd3-skeleton span { display:block; height:10px; border-radius:6px; background:var(--sr-color-border-default); animation:wd3-pulse 1.4s ease-in-out infinite; }
.wd3-skeleton span:last-child { width:60%; }
@keyframes wd3-pulse { 50% { opacity:.45; } }
.wd3-note { display:flex; gap:6px; align-items:flex-start; font-size:12px; color:var(--sr-color-text-tertiary); margin-top:10px; line-height:1.4; }
.wd3-label { display:block; font-size:13px; font-weight:500; color:var(--sr-color-text-secondary); margin:6px 0 6px; }
.wd3-input { width:100%; min-height:44px; border-radius:10px; border:1px solid var(--sr-color-border-control); background:var(--sr-color-surface-default); color:var(--sr-color-text-primary); padding:10px 12px; font-size:16px; }
.wd3-input:disabled { opacity:.55; }
.wd3-textarea { min-height:112px; resize:vertical; line-height:1.45; }
.wd3-hint { font-size:12px; color:var(--sr-color-text-tertiary); margin-top:6px; }
.wd3-empty-line { margin:0 0 10px; }
.wd3-chips { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px; }
.wd3-chip { display:inline-flex; align-items:center; gap:2px; max-width:100%; border-radius:999px; border:1px solid var(--sr-color-border-default); background:var(--sr-color-surface-raised); padding:2px 2px 2px 12px; font-size:13px; font-weight:500; }
.wd3-chip-text { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.wd3-chip button { display:inline-flex; align-items:center; justify-content:center; width:28px; height:28px; border:0; border-radius:999px; background:transparent; color:var(--sr-color-text-tertiary); cursor:pointer; flex-shrink:0; }
.wd3-chip button:hover { background:var(--sr-color-surface-hover); color:var(--sr-color-text-primary); }
.wd3-add { display:flex; gap:8px; }
.wd3-btn { min-height:44px; border-radius:10px; font-weight:600; font-size:14px; padding:0 18px; cursor:pointer; border:1px solid transparent; }
.wd3-btn:disabled { cursor:default; }
.wd3-primary { background:var(--sr-color-action-primary); color:var(--sr-color-text-on-brand); }
.wd3-primary:disabled { background:var(--sr-color-surface-hover); color:var(--sr-color-text-tertiary); }
.wd3-secondary { background:transparent; color:var(--sr-color-text-primary); border-color:var(--sr-color-border-default); }
.wd3-secondary:disabled { opacity:.5; }
.wd3-foot { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 16px 12px 22px; border-top:1px solid var(--sr-color-border-subtle); }
.wd3-error { display:inline-flex; align-items:center; gap:6px; font-size:13px; color:var(--sr-color-status-error-foreground); line-height:1.35; }
@media (max-width:767px) {
  .wd3-grabber { display:block; width:36px; height:4px; border-radius:999px; background:var(--sr-color-border-default); margin:8px auto 0; }
  .wd3-head { padding:12px 20px 12px; }
  .wd3-layout { display:block; overflow:auto; }
  .wd3-list { border-right:0; background:transparent; padding:0; }
  .wd3-row { border-radius:0; padding:14px 20px; min-height:64px; margin:0; border-bottom:1px solid var(--sr-color-border-subtle); }
  .wd3-row.on { background:transparent; }
  .wd3-row-label { font-size:13px; }
  .wd3-row-value { font-size:15px; }
  .wd3-phone-list .wd3-editor { display:none; }
  .wd3-phone-editing .wd3-list, .wd3-phone-editing .wd3-head { display:none; }
  .wd3-editor-head { padding:14px 16px 6px 8px; }
  .wd3-back { display:inline-flex; margin:-8px 0 0 0; }
  .wd3-editor-body { padding:6px 16px 16px; }
  .wd3-foot { flex-direction:column-reverse; align-items:stretch; padding:12px 16px calc(12px + env(safe-area-inset-bottom)); gap:8px; }
  .wd3-save { width:100%; min-height:52px; font-size:16px; }
  .wd3-error { justify-content:center; }
}
`;
