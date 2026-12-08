/**
 * Ways into "How SpyReels writes for you" outside Viral Posts: a card in
 * Settings and a small "Your voice" button in the AI coach and remakes.
 * Renders nothing unless WRITES_DIALOG_V2 is on.
 */
import { useState } from "react";
import { ChevronRight, Mic } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { RemakeHowSpyReelsWritesDialog } from "@/components/RemakeHowSpyReelsWritesDialog";
import { STYLE_LABELS, VOICE_LABELS } from "@shared/writingProfile";

export function WritingProfileEntry({
  variant,
  className,
}: {
  variant: "card" | "button";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const profile = trpc.preferences.writingProfile.useQuery(undefined, { staleTime: 60_000 });
  const data = profile.data?.enabled ? profile.data : null;
  if (!data) return null;

  const dialog = <RemakeHowSpyReelsWritesDialog open={open} onOpenChange={setOpen} />;

  if (variant === "button") {
    return (
      <>
        <button
          type="button"
          data-testid="writing-profile-button"
          onClick={() => setOpen(true)}
          title="How SpyReels writes for you"
          className={cn("inline-flex items-center gap-1.5", className)}
        >
          <Mic className="h-3.5 w-3.5" aria-hidden />
          Your voice
        </button>
        {dialog}
      </>
    );
  }

  const summary = [
    data.voice ? VOICE_LABELS[data.voice] : null,
    data.style ? STYLE_LABELS[data.style].title : null,
    data.pillars.length ? `${data.pillars.length} pillar${data.pillars.length === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <button
        type="button"
        data-testid="writing-profile-card"
        onClick={() => setOpen(true)}
        className={cn(
          "flex w-full items-center gap-3 rounded-lg border border-border/50 bg-card p-5 text-left transition-colors hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className
        )}
      >
        <Mic className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">How SpyReels writes for you</span>
          <span className="mt-1 block text-xs text-muted-foreground">
            Voice, audience, content pillars and Reel style. Every script and remake follows this.
          </span>
          {summary ? <span className="mt-1 block truncate text-xs text-foreground">{summary}</span> : null}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {dialog}
    </>
  );
}
