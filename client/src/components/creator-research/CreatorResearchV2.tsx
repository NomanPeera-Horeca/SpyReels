/**
 * Combined Creator Research page (Figma "18 — Sidebar + Creator Research",
 * approved 2026-11-23), behind RESEARCH_V2_MODE. One page instead of two:
 *
 *   Creator Research
 *   [ research box: platform · @username or profile link · timeframe · Research ]
 *   My creators | Explore creators
 *   - My creators: everyone researched (formerly Creator Radar). The whole row
 *     opens their videos; Refresh / Remove live in the ··· menu.
 *   - Explore creators: ready-made creators in the user's niche (Instagram).
 *
 * The research box itself is built by the page (Home.tsx) so every existing
 * research behaviour (profile preview, limits, sign-in hand-off, TikTok and
 * YouTube flows) is unchanged.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useSearch } from "wouter";
import { usePostHog } from "@posthog/react";
import { AlertCircle, ArrowRight, Loader2, MoreHorizontal, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { PlatformFullColorMark } from "@/design-system/platformMarks";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMyCreators, type MyCreatorJob } from "@/lib/myCreators";
import { compactCount, creatorRowStatus, initialResearchTab, type ResearchTab } from "./creatorResearchModel";
import { UnderlineTabs } from "./ResearchBoxV2";
import { trpc } from "@/lib/trpc";
import { useExperienceAccess } from "@/lib/experienceAccess";
import {
  LibraryCreatorVideos,
  PlatformLogoTabs,
  effectiveExplorePlatform,
  visibleExplorePlatforms,
  type ExplorePlatform,
  type LibraryCreator,
} from "./ExploreLibrary";

export type ExploreCreator = {
  id: number;
  handle: string;
  displayName: string;
  followerCount: number;
  avgEngagementRate: number;
  profilePicUrl: string;
  reelsAvailable: number;
};

export type ExploreProps = {
  creators: ExploreCreator[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  niches: Array<{ slug: string; name: string }>;
  selectedNicheSlug: string;
  onSelectNiche: (slug: string) => void;
  onOpen: (creator: ExploreCreator) => void;
};

const card =
  "rounded-[var(--sr-radius-12)] border border-[var(--sr-color-border-subtle)] bg-[var(--sr-color-surface-default)]";

function Avatar({ src, label, size }: { src?: string | null; label: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const letter = (label.replace(/^@/, "").trim()[0] ?? "?").toUpperCase();
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--sr-color-brand-surface-subtle)] text-sm font-medium text-[var(--sr-color-text-brand)]"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {src && !failed ? (
        <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} />
      ) : (
        letter
      )}
    </span>
  );
}

function ResearchTabs({ tab, onChange, myCount }: { tab: ResearchTab; onChange: (t: ResearchTab) => void; myCount: number }) {
  return (
    <UnderlineTabs
      items={[
        { id: "my" as const, label: myCount > 0 ? `My creators · ${myCount}` : "My creators" },
        { id: "explore" as const, label: "Explore creators" },
      ]}
      value={tab}
      onChange={onChange}
      ruled
      testIdPrefix="research-tab"
    />
  );
}

function CreatorRow({
  job,
  onOpen,
  canOpen,
  onRefresh,
  refreshing,
  onRemove,
}: {
  job: MyCreatorJob;
  onOpen: () => void;
  canOpen: boolean;
  onRefresh: () => void;
  refreshing: boolean;
  onRemove: () => void;
}) {
  const status = creatorRowStatus(job);
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onClick={e => e.stopPropagation()}
          onKeyDown={e => e.stopPropagation()}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--sr-radius-8)] text-[var(--sr-color-text-secondary)] hover:bg-[var(--sr-color-surface-hover)]"
          aria-label={`More options for @${job.handle}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64" onClick={e => e.stopPropagation()}>
        <DropdownMenuItem onSelect={onRefresh} disabled={refreshing || status.kind === "researching"}>
          <RefreshCw className={cn("mr-2 h-4 w-4", refreshing && "animate-spin")} />
          {job.status === "failed" ? "Try again" : "Refresh videos"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRemove} className="text-destructive focus:text-destructive">
          <Trash2 className="mr-2 h-4 w-4" />
          Remove from My creators
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // Figma "Edge · Researching a creator": a highlighted row with a progress bar.
  if (status.kind === "researching") {
    const pct = Math.max(4, Math.min(100, job.progressPercent ?? 0));
    return (
      <div
        className="flex items-center gap-3 rounded-[var(--sr-radius-12)] bg-[var(--sr-color-brand-surface-subtle)] px-4 py-4"
        data-testid="my-creator-row"
        aria-live="polite"
      >
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[var(--sr-color-text-brand)]" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[15px] font-semibold text-[var(--sr-color-text-primary)]">Researching @{job.handle}…</span>
            <PlatformFullColorMark platform={job.platform} size={16} />
          </div>
          <p className="mt-0.5 text-xs text-[var(--sr-color-text-secondary)]">
            {job.status === "pending" ? "Waiting to start." : "Finding their best videos."} Usually takes 1 to 3 minutes. You can leave this page.
          </p>
          <div
            className="mt-2 h-2 w-full max-w-xs overflow-hidden rounded-full bg-[var(--sr-color-surface-default)]"
            role="progressbar"
            aria-valuenow={job.progressPercent ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Research progress for @${job.handle}`}
          >
            <div className="h-full rounded-full bg-[var(--sr-color-brand-primary)] transition-all" style={{ width: `${pct}%` }} />
          </div>
        </div>
        {canOpen ? (
          <button
            type="button"
            onClick={onOpen}
            className="hidden shrink-0 items-center gap-1 text-sm font-medium text-[var(--sr-color-text-brand)] sm:flex"
          >
            See progress <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
        {menu}
      </div>
    );
  }

  return (
    <div
      role={canOpen ? "button" : undefined}
      tabIndex={canOpen ? 0 : undefined}
      onClick={canOpen ? onOpen : undefined}
      onKeyDown={e => {
        if (canOpen && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        card,
        "flex items-center gap-3 px-4 py-3 transition-colors",
        canOpen && "cursor-pointer hover:border-[var(--sr-color-brand-primary)]"
      )}
      data-testid="my-creator-row"
    >
      <Avatar src={job.profilePicUrl} label={job.handle} size={44} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[15px] font-semibold text-[var(--sr-color-text-primary)]">@{job.handle}</span>
          <PlatformFullColorMark platform={job.platform} size={16} />
        </div>
        <p
          className={cn(
            "mt-0.5 flex items-center gap-1.5 truncate text-xs",
            status.kind === "failed" ? "text-[var(--sr-color-status-error-foreground)]" : "text-[var(--sr-color-text-tertiary)]"
          )}
        >
          <span className="truncate">{status.text}</span>
        </p>
      </div>
      {canOpen ? (
        <span className="hidden shrink-0 items-center gap-1 text-sm font-medium text-[var(--sr-color-text-brand)] sm:flex">
          Open videos <ArrowRight className="h-4 w-4" aria-hidden />
        </span>
      ) : null}
      {menu}
    </div>
  );
}

function ExploreCard({
  creator,
  onOpen,
  audience = "followers",
}: {
  creator: ExploreCreator;
  onOpen: () => void;
  audience?: "followers" | "subscribers";
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(card, "flex flex-col gap-3 p-5 text-left transition-colors hover:border-[var(--sr-color-brand-primary)]")}
      data-testid="explore-creator-card"
    >
      <span className="flex min-w-0 items-center gap-3">
        <Avatar src={creator.profilePicUrl} label={creator.displayName || creator.handle} size={40} />
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold text-[var(--sr-color-text-primary)]">
            {creator.displayName || `@${creator.handle}`}
          </span>
          <span className="block truncate text-xs text-[var(--sr-color-text-secondary)]">
            @{creator.handle}
            {creator.followerCount > 0 ? ` · ${compactCount(creator.followerCount)} ${audience}` : ""}
          </span>
        </span>
      </span>
      {creator.reelsAvailable > 0 ? (
        <span className="text-sm text-[var(--sr-color-text-primary)]">
          {creator.reelsAvailable} top videos ready to remake
        </span>
      ) : null}
      <span className="flex items-center gap-1 text-sm font-medium text-[var(--sr-color-text-brand)]">
        See their top videos <ArrowRight className="h-4 w-4" aria-hidden />
      </span>
    </button>
  );
}

function EmptyBlock({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className={cn(card, "flex flex-col items-center px-6 py-10 text-center")}>
      <p className="text-base font-semibold text-[var(--sr-color-text-primary)]">{title}</p>
      <p className="mt-1 max-w-md text-sm text-[var(--sr-color-text-secondary)]">{body}</p>
      {children ? <div className="mt-4 flex justify-center">{children}</div> : null}
    </div>
  );
}

function ExploreGrid({ explore, limit }: { explore: ExploreProps; limit?: number }) {
  if (explore.loading) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label="Loading creators">
        {Array.from({ length: limit ?? 6 }).map((_, i) => (
          <div key={i} className={cn(card, "h-[132px] animate-pulse")} />
        ))}
      </div>
    );
  }
  if (explore.error) {
    return (
      <EmptyBlock title="Couldn't load creators" body="Check your connection and try again.">
        <Button variant="outline" size="sm" onClick={explore.onRetry}>
          Try again
        </Button>
      </EmptyBlock>
    );
  }
  const list = limit ? explore.creators.slice(0, limit) : explore.creators;
  if (list.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {list.map(c => (
        <ExploreCard key={c.id} creator={c} onOpen={() => explore.onOpen(c)} />
      ))}
    </div>
  );
}

/** Pure: the "account gone" card's handle and platform from the URL (?gone=&platform=). Exported for tests. */
export function accountGoneFromSearch(search: string): { handle: string; platform: "tiktok" | "youtube" } | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const handle = (params.get("gone") ?? "").replace(/^@+/, "").trim();
  const platform = params.get("platform");
  if (!handle || handle.length > 100 || (platform !== "tiktok" && platform !== "youtube")) return null;
  return { handle, platform };
}

const PLATFORM_NAME = { tiktok: "TikTok", youtube: "YouTube" } as const;

/** RESEARCH_ACCOUNT_GONE_CARD (Figma page 24): the researched account was deleted or renamed. */
export function AccountGoneCard({
  handle,
  platform,
  onExplore,
  onDismiss,
}: {
  handle: string;
  platform: "tiktok" | "youtube";
  onExplore: () => void;
  onDismiss: () => void;
}) {
  const name = PLATFORM_NAME[platform];
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-[var(--sr-radius-12)] border border-amber-300 bg-amber-50 p-4 dark:border-amber-700/60 dark:bg-amber-950/40"
      data-testid="account-gone-card"
    >
      <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold text-[var(--sr-color-text-primary)]">
          @{handle} isn't on {name} anymore
        </p>
        <p className="mt-1 text-[13px] text-[var(--sr-color-text-secondary)]">
          {name} says this account was deleted or renamed, so there are no videos to research. Nothing was added to your Radar.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button size="sm" onClick={onExplore} className="w-full sm:w-auto">
            Explore creators in your niche
          </Button>
          <Button size="sm" variant="outline" onClick={onDismiss} className="w-full sm:w-auto">
            Dismiss
          </Button>
        </div>
        <p className="mt-2 text-xs text-[var(--sr-color-text-tertiary)]">Know their new handle? Type it above.</p>
      </div>
    </div>
  );
}

export function CreatorResearchV2({ researchBox, explore }: { researchBox: ReactNode; explore: ExploreProps }) {
  const { resolvedTheme } = useTheme();
  const search = useSearch();
  const mine = useMyCreators("updated");
  const requested = new URLSearchParams(search).get("tab");
  const [tab, setTab] = useState<ResearchTab | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<MyCreatorJob | null>(null);
  const posthog = usePostHog();
  const gone = accountGoneFromSearch(search);
  const [goneDismissed, setGoneDismissed] = useState<string | null>(null);
  const showGone = gone !== null && goneDismissed !== `${gone.platform}:${gone.handle}`;
  useEffect(() => {
    if (showGone && gone) posthog?.capture("research_account_gone_shown", { platform: gone.platform });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showGone, gone?.platform, gone?.handle]);
  const closeGone = (action: "explore" | "dismiss") => {
    if (!gone) return;
    posthog?.capture(`research_account_gone_${action}`, { platform: gone.platform });
    setGoneDismissed(`${gone.platform}:${gone.handle}`);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("gone");
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {
      /* keep the page as is */
    }
    if (action === "explore") setTab("explore");
  };

  // Pick the starting tab once the list is known (a URL ?tab= wins).
  useEffect(() => {
    if (tab !== null) return;
    if (requested === "my" || requested === "explore") setTab(requested);
    else if (mine.loaded) setTab(initialResearchTab(null, mine.jobs.length > 0));
  }, [tab, requested, mine.loaded, mine.jobs.length]);
  const activeTab: ResearchTab = tab ?? initialResearchTab(requested, mine.jobs.length > 0);
  const firstVisit = mine.loaded && mine.jobs.length === 0;
  const selectedNicheName =
    explore.niches.find(n => n.slug === explore.selectedNicheSlug)?.name ?? (explore.selectedNicheSlug === "all" ? "All niches" : "");

  // TikTok + YouTube creators from the library (EXPLORE_LIBRARY_MODE). Free: no research used.
  const { access } = useExperienceAccess();
  const libraryOn = access.exploreLibrary && activeTab === "explore";
  const libraryNiche = explore.selectedNicheSlug === "all" ? null : selectedNicheName || null;
  const tiktokQ = trpc.viralPosts.exploreCreators.useQuery({ platform: "tiktok", nicheName: libraryNiche }, { enabled: libraryOn, staleTime: 5 * 60_000 });
  const youtubeQ = trpc.viralPosts.exploreCreators.useQuery({ platform: "youtube", nicheName: libraryNiche }, { enabled: libraryOn, staleTime: 5 * 60_000 });
  const tiktokCreators: LibraryCreator[] = libraryOn ? tiktokQ.data ?? [] : [];
  const youtubeCreators: LibraryCreator[] = libraryOn ? youtubeQ.data ?? [] : [];
  const libraryLoading = libraryOn && (tiktokQ.isLoading || youtubeQ.isLoading);
  const visiblePlatforms: ExplorePlatform[] = libraryOn
    ? visibleExplorePlatforms({
        instagram: { count: explore.creators.length, loading: explore.loading },
        tiktok: tiktokCreators.length,
        youtube: youtubeCreators.length,
      })
    : ["instagram"];
  const [platformChoice, setPlatformChoice] = useState<ExplorePlatform>("instagram");
  const explorePlatform = effectiveExplorePlatform(platformChoice, visiblePlatforms);
  const [openLibraryCreator, setOpenLibraryCreator] = useState<LibraryCreator | null>(null);
  // "Still finding creators" only when Instagram, TikTok and YouTube are all empty.
  const nothingAnywhere =
    !explore.loading && !explore.error && explore.creators.length === 0 && !libraryLoading && tiktokCreators.length === 0 && youtubeCreators.length === 0;
  const libraryList = explorePlatform === "tiktok" ? tiktokCreators : youtubeCreators;

  return (
    <div
      className={cn(resolvedTheme === "dark" ? "sr-scope-dark" : "sr-scope-light", "sr-mode-product", "mx-auto w-full max-w-[880px] px-2 pb-12 pt-4 sm:px-0 sm:pt-8")}
      style={{ background: "transparent" }}
      data-testid="creator-research-v2"
    >
      <header className="mb-6">
        <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-[var(--sr-color-text-primary)]">Creator Research</h1>
        <p className="mt-1 text-sm text-[var(--sr-color-text-secondary)]">
          See any creator's best videos, then remake them in your style.
        </p>
      </header>

      <section className={cn(card, "mb-8 p-5")} aria-label="Research a creator">
        {researchBox}
      </section>

      <ResearchTabs tab={activeTab} onChange={setTab} myCount={mine.jobs.length} />

      {showGone && gone ? (
        <div className="mt-5">
          <AccountGoneCard
            handle={gone.handle}
            platform={gone.platform}
            onExplore={() => closeGone("explore")}
            onDismiss={() => closeGone("dismiss")}
          />
        </div>
      ) : null}

      <div className="mt-5" role="tabpanel">
        {activeTab === "my" ? (
          mine.loading ? (
            <div className="space-y-3" aria-label="Loading your creators">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className={cn(card, "h-[70px] animate-pulse")} />
              ))}
            </div>
          ) : mine.jobs.length === 0 ? (
            <div className="space-y-4">
              <EmptyBlock title="No creators yet" body="Research anyone above, or tap one of these to start. It's free." />
              <ExploreGrid explore={explore} limit={3} />
            </div>
          ) : (
            <div className="space-y-3">
              {mine.jobs.map(job => (
                <CreatorRow
                  key={`${job.platform}-${job.id}`}
                  job={job}
                  canOpen={mine.canOpen(job)}
                  onOpen={() => mine.open(job, "research")}
                  onRefresh={() => mine.refresh(job)}
                  refreshing={mine.isRefreshing(job)}
                  onRemove={() => setConfirmRemove(job)}
                />
              ))}
            </div>
          )
        ) : openLibraryCreator ? (
          <LibraryCreatorVideos
            creator={openLibraryCreator}
            onBack={() => setOpenLibraryCreator(null)}
            avatar={<Avatar src={openLibraryCreator.profilePicUrl} label={openLibraryCreator.displayName || openLibraryCreator.handle} size={44} />}
          />
        ) : (
          <div className="space-y-5">
            {firstVisit ? (
              <div className="flex items-center gap-2 rounded-[var(--sr-radius-12)] bg-[var(--sr-color-brand-surface-subtle)] px-4 py-3 text-sm text-[var(--sr-color-text-primary)]">
                <Sparkles className="h-4 w-4 shrink-0 text-[var(--sr-color-text-brand)]" aria-hidden />
                New here? Tap any creator below to see their best videos. No typing, and it doesn't use your researches.
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              {visiblePlatforms.length > 1 || explorePlatform !== "instagram" ? (
                <PlatformLogoTabs platforms={visiblePlatforms} value={explorePlatform} onChange={setPlatformChoice} />
              ) : null}
              <h2 className="text-lg font-semibold text-[var(--sr-color-text-primary)]">Popular in</h2>
              <Select
                value={explore.selectedNicheSlug}
                onValueChange={slug => {
                  setOpenLibraryCreator(null);
                  explore.onSelectNiche(slug);
                }}
              >
                <SelectTrigger className="h-9 w-auto min-w-[12rem]" aria-label="Niche">
                  <SelectValue placeholder={selectedNicheName || "Pick a niche"} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All niches</SelectItem>
                  {explore.niches.map(n => (
                    <SelectItem key={n.slug} value={n.slug}>
                      {n.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {nothingAnywhere ? (
              <EmptyBlock
                title="We're still finding creators in this niche"
                body="New niches fill up within a few hours. Meanwhile, research any creator above or pick another niche."
              />
            ) : explorePlatform === "instagram" ? (
              <ExploreGrid explore={explore} />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="explore-library-grid">
                {libraryList.map((c, i) => (
                  <ExploreCard
                    key={c.key}
                    audience={c.platform === "youtube" ? "subscribers" : "followers"}
                    creator={{
                      id: i,
                      handle: c.handle,
                      displayName: c.displayName ?? "",
                      followerCount: c.followerCount,
                      avgEngagementRate: 0,
                      profilePicUrl: c.profilePicUrl ?? "",
                      reelsAvailable: c.videoCount,
                    }}
                    onOpen={() => setOpenLibraryCreator(c)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <AlertDialog open={confirmRemove !== null} onOpenChange={open => !open && setConfirmRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove @{confirmRemove?.handle}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes them from My creators and deletes the videos stored for this research. You can research them again
              later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                if (confirmRemove) mine.remove(confirmRemove);
                setConfirmRemove(null);
              }}
              disabled={mine.removing}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
