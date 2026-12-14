import { useAuth } from "@/_core/hooks/useAuth";
import "@/design-system/tokens.css";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { getLoginUrl } from "@/const";
import ExportJobTracker from "@/components/ExportJobTracker";
import {
  ScrapeJobProgressUI,
  openScrapeDashboard,
} from "@/components/ScrapeJobProgressUI";
import { useActiveResearchJobs } from "@/lib/activeResearchJobs";
import { useScrapeCompletionNotifier } from "@/hooks/useScrapeCompletionNotifier";
import type { ScrapeProgressSnapshot } from "@shared/scrapeProgressUi";
import { useActivityHeartbeat } from "@/hooks/useActivityHeartbeat";
import { useIsMobile } from "@/hooks/useMobile";
import {
  LayoutDashboard,
  LogOut,
  PanelLeft,
  Bookmark,
  FileText,
  Settings,
  CreditCard,
  Inbox,
  CalendarDays,
  Sparkles,
  Search,
  ClipboardPaste,
  Compass,
  Shield,
  Radar,
  Sun,
  Users,
  TrendingUp,
  Images,
  Clapperboard,
  Flame,
  Home as HomeIcon,
} from "lucide-react";
import { useExperienceAccess } from "@/lib/experienceAccess";
import LandingPage from "@/pages/LandingPage";
import { redirectSignedOutToMarketing } from "@/lib/marketingOrigin";
import { CSSProperties, Fragment, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { DashboardLayoutSkeleton } from "./DashboardLayoutSkeleton";
import Tooltip from "@/components/Tooltip";
import { SpyReelsWordmark } from "@/components/SpyReelsWordmark";
import { SPYREELS_LOGO_PATH } from "@/lib/brandAssets";
import { CreateWorkspaceModal } from "@/components/CreateWorkspaceModal";
import { SendToWorkspaceModal } from "@/components/SendToWorkspaceModal";
import { ShareLinkModal } from "@/components/ShareLinkModal";
import { WorkspaceSwitcher } from "@/components/WorkspaceSwitcher";
import { Button } from "./ui/button";
import {
  type ThemePreference,
  useTheme,
} from "@/contexts/ThemeContext";
import { isCarouselsNavActive } from "@/components/carousel-studio/carouselsHub";
import { isAdminPanelClient } from "@/admin/isAdminClient";
import { isDiscoveryV1Enabled } from "@/lib/featureFlags";
import { PwaInstallBanner } from "@/components/PwaInstallBanner";
import { getCurrentAppPath, recordAppNavigation } from "@shared/appNavigation";
import { resolvePrimaryNicheLabel } from "@shared/primaryNiche";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";
import {
  ASK_AGENT_PATH,
  SETTINGS_PATH,
  accountSubtitle,
  buildSidebarV2Sections,
  isSidebarV2Active,
} from "./sidebarV2";

const adminMenuItems = [{ icon: Shield, label: "Admin", path: "/admin" }];

/** Verbatim `data-tip` strings from docs/build-spec/spyreels-research-mockup-v2-2.html sidebar nav */
const SIDEBAR_NAV_TOOLTIPS: Partial<Record<string, string>> = {
  "/dashboard": "See past research results and saved reel data",
  "/discovery": "Describe your niche, find viral reels in your niche",
  "/discover-creators":
    "Describe your niche, find peer creators worth studying and remaking",
  "/my-virality-report":
    "See why your reels do or don't go viral, based on your own posting history.",
  "/research": "Spy on any public Instagram creator",
  "/collected": "Individual reels you've saved from past research",
  "/history":
    "Creator Radar: live reel stats from each spy session. Refresh pulls new posts since last sync (fresh window, not a full backfill).",
  "/scripts": "Your AI-generated scripts library",
  // "/ideas": "Turn a rough idea into a viral-ready script",
  "/plan": "30-day content calendar with AI-generated ideas",
  "/studio": "Agent for short-form video creation",
  "/carousels":
    "Create a carousel or reopen recent work",
  "/carousels/library":
    "Browse and reopen carousels you have already generated",
  "/carousel-library":
    "Browse and reopen carousels you have already generated",
  "/broll-library":
    "Match Pexels stock video B-roll to your Reel scripts by beat",
  "/saved": "Reels you bookmarked for later",
  "/viral-posts":
    "Viral videos picked for your niche, updated daily",
  "/interests":
    "Niches and creators for sidebar recommendations and the /research feed",
};

const SIDEBAR_WIDTH_KEY = "sidebar-width";
const DEFAULT_WIDTH = 260;
const MIN_WIDTH = 200;
const MAX_WIDTH = 480;

type SidebarNavItem = {
  icon: LucideIcon;
  label: string;
  path: string;
  badge?: "new" | "beta";
  featured?: boolean;
};

type SidebarNavSection = {
  id: string;
  label: string;
  items: SidebarNavItem[];
};

/**
 * Carousels, B-Roll Library, and My Virality Report stay admin-only until polished.
 * Gate with the same email check as `/admin` (`VITE_ADMIN_EMAIL`).
 */
function buildNavSections(showUnpolishedTools: boolean, homeV2 = false): SidebarNavSection[] {
  // Home v2 (server switch): a Home item above Create, as in the Figma Home v2 frames.
  // Everyone else keeps today's sidebar exactly.
  const home: SidebarNavSection[] = homeV2
    ? [{ id: "home", label: "", items: [{ icon: HomeIcon, label: "Home", path: "/" }] }]
    : [];
  return [
    ...home,
    {
      id: "create",
      label: "Create",
      items: [
        { icon: Sparkles, label: "Agent", path: "/studio", badge: "beta", featured: true },
        { icon: CalendarDays, label: "30-Day Plan", path: "/plan" },
        // { icon: Lightbulb, label: "Idea to Script", path: "/ideas" },
        ...(showUnpolishedTools
          ? [
              { icon: Images, label: "Carousels", path: "/carousels", badge: "new" as const },
              {
                icon: Clapperboard,
                label: "B-Roll Library",
                path: "/broll-library",
                badge: "new" as const,
              },
            ]
          : []),
        { icon: FileText, label: "My Scripts", path: "/scripts" },
        { icon: ClipboardPaste, label: "Paste Script", path: "/paste" },
      ],
    },
    {
      id: "discover",
      label: "Discover",
      items: [
        ...(isDiscoveryV1Enabled
          ? [
              { icon: Compass, label: "Discovery", path: "/discovery" as const },
              {
                icon: Users,
                label: "Discover Creators",
                path: "/discover-creators" as const,
              },
            ]
          : []),
        { icon: Search, label: "Spy Viral Reels", path: "/research" },
        { icon: Flame, label: "Viral Posts", path: "/viral-posts" },
        { icon: Inbox, label: "Collected Reels", path: "/collected" },
        { icon: Radar, label: "Creator Radar", path: "/history" },
        { icon: Bookmark, label: "Saved Reels", path: "/saved" },
        ...(showUnpolishedTools
          ? [
              {
                icon: TrendingUp,
                label: "My Virality Report",
                path: "/my-virality-report" as const,
              },
            ]
          : []),
      ],
    },
    {
      id: "overview",
      label: "Overview",
      items: [{ icon: LayoutDashboard, label: "Dashboard", path: "/dashboard" }],
    },
    {
      id: "account",
      label: "Account",
      items: [
        { icon: Settings, label: "Settings", path: "/settings" },
        { icon: CreditCard, label: "Billing", path: "/billing" },
      ],
    },
  ];
}

function isSidebarPathActive(location: string, path: string, homeV2 = false): boolean {
  if (path === "/") return location === "/";
  if (path === "/research") {
    return location === "/research" || (!homeV2 && location === "/");
  }
  if (path === "/scripts") {
    return location === "/scripts" || location.startsWith("/scripts/");
  }
  if (path === "/carousels") {
    return isCarouselsNavActive(location);
  }
  if (path === "/admin") {
    return location === "/admin" || location.startsWith("/admin/");
  }
  return location === path;
}

function SidebarNicheCard({
  nicheLabel,
  targetAudience,
}: {
  nicheLabel: string;
  targetAudience: string | null;
}) {
  return (
    <div className="mx-2 mb-2 min-h-[4.75rem] rounded-xl border border-sidebar-border bg-background px-3 py-2.5 group-data-[collapsible=icon]:hidden">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Your niche
      </p>
      <p className="text-sm font-semibold leading-tight text-foreground">{nicheLabel}</p>
      <p className="mt-0.5 line-clamp-2 min-h-[2rem] text-xs text-muted-foreground">
        {targetAudience || "\u00a0"}
      </p>
    </div>
  );
}

/**
 * Figma Badge (34:5), Tone=Brand: light brand tint, brand text, Product / Caption
 * (Inter 12, regular), sentence case. On the selected (filled) row it turns white
 * so it stays readable. "Beta" = in testing (Agent); "New" = recently added.
 */
function NavBadge({ active, kind }: { active: boolean; kind: "new" | "beta" }) {
  return (
    <span
      className={cn(
        "ml-auto shrink-0 rounded-full border px-2 py-px text-[12px] font-normal leading-4",
        active
          ? "border-primary-foreground/50 text-primary-foreground"
          : "border-transparent bg-[var(--sr-color-brand-surface-subtle)] text-[var(--sr-color-text-brand)]"
      )}
    >
      {kind === "beta" ? "Beta" : "New"}
    </span>
  );
}

function SidebarNavLink({
  item,
  isActive,
  mockupTooltip,
}: {
  item: SidebarNavItem;
  isActive: boolean;
  mockupTooltip?: string;
}) {
  const menuButton = (
    <SidebarMenuButton
      asChild
      isActive={isActive}
      tooltip={mockupTooltip ? undefined : item.label}
      className={cn(
        "h-10 transition-all font-normal",
        isActive &&
          "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground data-[active=true]:bg-primary data-[active=true]:text-primary-foreground [&>svg]:text-primary-foreground",
        !isActive &&
          item.featured &&
          "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary data-[active=true]:bg-primary/10"
      )}
    >
      <Link href={item.path}>
        <item.icon className="h-4 w-4" />
        <span>{item.label}</span>
        {item.badge ? <NavBadge active={isActive} kind={item.badge} /> : null}
      </Link>
    </SidebarMenuButton>
  );

  return (
    <SidebarMenuItem>
      {mockupTooltip ? (
        <Tooltip content={mockupTooltip} side="right">
          {menuButton}
        </Tooltip>
      ) : (
        menuButton
      )}
    </SidebarMenuItem>
  );
}

/**
 * Sidebar v2 (SIDEBAR_V2_MODE): the selected item uses the Figma Nav Item
 * "Active" look (light brand tint, brand text), not a solid fill.
 */
const V2_ACTIVE =
  "shadow-none! bg-[var(--sr-color-brand-surface-subtle)] text-[var(--sr-color-text-brand)] font-medium hover:bg-[var(--sr-color-brand-surface-subtle)] hover:text-[var(--sr-color-text-brand)] data-[active=true]:bg-[var(--sr-color-brand-surface-subtle)] data-[active=true]:text-[var(--sr-color-text-brand)] [&>svg]:text-[var(--sr-color-text-brand)]";

function SidebarV2Link({
  item,
  isActive,
}: {
  item: { icon: LucideIcon; label: string; path: string; badge?: "new" };
  isActive: boolean;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={isActive}
        tooltip={item.label}
        className={cn("h-10 font-normal transition-colors", isActive && V2_ACTIVE)}
      >
        <Link href={item.path} aria-current={isActive ? "page" : undefined}>
          <item.icon className="h-4 w-4" />
          <span>{item.label}</span>
          {item.badge ? <NavBadge active={false} kind={item.badge} /> : null}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** The main action, first in the sidebar: a solid brand button with a "Beta" badge. Icon only when collapsed. */
function AskAgentButton({ isActive }: { isActive: boolean }) {
  return (
    <SidebarMenu className="px-2 pb-1">
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          isActive={isActive}
          tooltip="Ask Agent (Beta)"
          className="h-11 bg-primary font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground data-[active=true]:bg-primary data-[active=true]:text-primary-foreground group-data-[collapsible=icon]:justify-center [&>svg]:text-primary-foreground"
        >
          <Link href={ASK_AGENT_PATH} data-testid="sidebar-ask-agent">
            <Sparkles className="h-4 w-4" />
            <span className="group-data-[collapsible=icon]:hidden">Ask Agent</span>
            <span className="ml-auto shrink-0 rounded-full bg-[var(--sr-color-brand-surface-subtle)] px-2 py-px text-[12px] font-normal leading-4 text-[var(--sr-color-text-brand)] group-data-[collapsible=icon]:hidden">
              Beta
            </span>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem(SIDEBAR_WIDTH_KEY);
    return saved ? parseInt(saved, 10) : DEFAULT_WIDTH;
  });
  const { loading, user } = useAuth();

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, sidebarWidth.toString());
  }, [sidebarWidth]);

  if (loading) {
    return <DashboardLayoutSkeleton />;
  }

  if (!user) {
    if (redirectSignedOutToMarketing()) {
      return <DashboardLayoutSkeleton />;
    }
    return <LandingPage />;
  }

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": `${sidebarWidth}px`,
        } as CSSProperties
      }
    >
      <DashboardLayoutContent setSidebarWidth={setSidebarWidth}>
        {children}
      </DashboardLayoutContent>
    </SidebarProvider>
  );
}

type DashboardLayoutContentProps = {
  children: React.ReactNode;
  setSidebarWidth: (width: number) => void;
};

function DashboardLayoutContent({
  children,
  setSidebarWidth,
}: DashboardLayoutContentProps) {
  const { user, logout } = useAuth();
  useActivityHeartbeat(Boolean(user));
  const [location, setLocation] = useLocation();
  const searchString = useSearch();
  const { state, toggleSidebar, setOpen } = useSidebar();
  const isCollapsed = state === "collapsed";
  const { activeJobs } = useActiveResearchJobs();
  useScrapeCompletionNotifier();
  const [isResizing, setIsResizing] = useState(false);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const { themePreference, setThemePreference, switchable, resolvedTheme } = useTheme();
  const { access: experienceAccess } = useExperienceAccess();
  const homeV2 = experienceAccess.home === "v2";
  const sidebarV2 = experienceAccess.sidebar === "v2";
  const navSections = buildNavSections(isAdminPanelClient(user), homeV2);
  const v2Sections = buildSidebarV2Sections({ homeV2, showUnpolishedTools: isAdminPanelClient(user) });
  const flatNavItems = sidebarV2
    ? [
        { icon: Sparkles, label: "Agent", path: ASK_AGENT_PATH },
        ...v2Sections.flatMap((section) => section.items),
        { icon: Settings, label: "Settings", path: SETTINGS_PATH },
      ]
    : navSections.flatMap((section) => section.items);
  const isItemActive = (path: string) =>
    sidebarV2 ? isSidebarV2Active(location, path, homeV2) : isSidebarPathActive(location, path, homeV2);

  const onboardingStateQuery = trpc.onboarding.getState.useQuery(undefined, {
    staleTime: 60_000,
  });
  const homeContextQuery = trpc.homeV2.context.useQuery(undefined, {
    enabled: homeV2,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const legacyNicheLabel = resolvePrimaryNicheLabel({
    businessDescription: onboardingStateQuery.data?.businessDescription,
    targetAudience: onboardingStateQuery.data?.targetAudience,
    selectedNicheSlugs: onboardingStateQuery.data?.selectedNicheSlugs,
    activeNicheLabel: onboardingStateQuery.data?.activeNicheLabel,
  });
  const nicheLabel =
    homeV2 && homeContextQuery.data?.nicheLabel
      ? homeContextQuery.data.nicheLabel
      : legacyNicheLabel;

  const savedTargetAudience = onboardingStateQuery.data?.targetAudience?.trim() || null;
  const targetAudience =
    savedTargetAudience?.toLowerCase() === "instagram reels viewers"
      ? "Short-form video creators"
      : savedTargetAudience;

  const activeMenuItem =
    flatNavItems.find((item) => isItemActive(item.path)) ??
    adminMenuItems.find((item) => isSidebarPathActive(location, item.path));

  useEffect(() => {
    recordAppNavigation(getCurrentAppPath());
  }, [location, searchString]);

  // Sidebar v2: tablets (768-1023px) start with the icons-only sidebar. Once per visit;
  // the toggle still opens it.
  const tabletCollapsedRef = useRef(false);
  useEffect(() => {
    if (!sidebarV2 || tabletCollapsedRef.current) return;
    tabletCollapsedRef.current = true;
    const w = window.innerWidth;
    if (w >= 768 && w < 1024) setOpen(false);
  }, [sidebarV2, setOpen]);

  useEffect(() => {
    if (isCollapsed) {
      setIsResizing(false);
    }
  }, [isCollapsed]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;
      const sidebarLeft = sidebarRef.current?.getBoundingClientRect().left ?? 0;
      const newWidth = e.clientX - sidebarLeft;
      if (newWidth >= MIN_WIDTH && newWidth <= MAX_WIDTH) {
        setSidebarWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    }

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, setSidebarWidth]);

  return (
    <>
      <CreateWorkspaceModal />
      <SendToWorkspaceModal />
      <ShareLinkModal />
      {user ? <ExportJobTracker /> : null}
      <div className="relative" ref={sidebarRef}>
        <Sidebar
          collapsible="icon"
          className={cn(
            "border-r-0",
            // Sidebar v2 uses the Figma --sr-* tokens; the scope gives them their light/dark values.
            sidebarV2 && (resolvedTheme === "dark" ? "sr-scope-dark" : "sr-scope-light")
          )}
          disableTransition={isResizing}
        >
          <WorkspaceSwitcher />
          {activeJobs.length > 0 ? (
            <div className="flex flex-col gap-1">
              {activeJobs.map((job) => {
                const snapshot: ScrapeProgressSnapshot = {
                  jobId: job.jobId,
                  handle: job.handle,
                  status: job.status,
                  progressPercent: job.progressPercent,
                  reelsFound: job.itemsFound,
                  currentStep: job.currentStep,
                  estimatedTotal: job.estimatedTotal,
                };
                return (
                  <ScrapeJobProgressUI
                    key={`${job.platform}-${job.jobId}`}
                    snapshot={snapshot}
                    variant="sidebar"
                    onOpen={() => {
                      if (job.platform === "instagram") {
                        openScrapeDashboard(setLocation, job.jobId, "research");
                      } else if (job.platform === "tiktok") {
                        setLocation(
                          `/research?platform=tiktok&jobId=${job.jobId}&from=research`
                        );
                      } else {
                        setLocation(
                          `/research?platform=youtube&jobId=${job.jobId}&from=research`
                        );
                      }
                    }}
                  />
                );
              })}
            </div>
          ) : null}
          <SidebarHeader className="h-16 justify-center">
            <div className="flex items-center gap-3 px-2 transition-all w-full">
              <button
                onClick={toggleSidebar}
                className="h-8 w-8 flex items-center justify-center hover:bg-accent rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
                aria-label="Toggle navigation"
              >
                {isCollapsed ? (
                  <img
                    src={SPYREELS_LOGO_PATH}
                    alt="SpyReels"
                    className="h-6 w-6"
                  />
                ) : (
                  <PanelLeft className="h-4 w-4 text-muted-foreground" />
                )}
              </button>
              {!isCollapsed ? (
                <Link href={sidebarV2 && homeV2 ? "/" : "/research"} className="min-w-0 hover:opacity-90">
                  <SpyReelsWordmark />
                </Link>
              ) : null}
            </div>
          </SidebarHeader>

          {sidebarV2 ? (
            <AskAgentButton isActive={isItemActive(ASK_AGENT_PATH)} />
          ) : !isCollapsed ? (
            <SidebarNicheCard nicheLabel={nicheLabel} targetAudience={targetAudience} />
          ) : null}

          <SidebarContent className="gap-0">
            <SidebarMenu className="px-2 py-1">
              {sidebarV2
                ? v2Sections.map((section) => (
                    <Fragment key={section.id}>
                      {section.label ? (
                        <div className="px-3 pt-4 pb-1 text-xs font-normal text-muted-foreground group-data-[collapsible=icon]:hidden">
                          {section.label}
                        </div>
                      ) : null}
                      {section.items.map((item) => (
                        <SidebarV2Link key={item.path} item={item} isActive={isItemActive(item.path)} />
                      ))}
                    </Fragment>
                  ))
                : null}
              {!sidebarV2 && navSections.map((section) => (
                <Fragment key={section.id}>
                  {section.label ? (
                    <div className="px-3 pt-4 pb-1 text-xs font-medium text-muted-foreground uppercase tracking-wider group-data-[collapsible=icon]:hidden">
                      {section.label}
                    </div>
                  ) : null}
                  {section.items.map((item) => (
                    <SidebarNavLink
                      key={item.path}
                      item={item}
                      isActive={isSidebarPathActive(location, item.path, homeV2)}
                      mockupTooltip={SIDEBAR_NAV_TOOLTIPS[item.path]}
                    />
                  ))}
                </Fragment>
              ))}
              {isAdminPanelClient(user) ? (
                <>
                  <div className="px-3 pt-4 pb-1 text-xs font-medium text-muted-foreground uppercase tracking-wider group-data-[collapsible=icon]:hidden">
                    Admin
                  </div>
                  {adminMenuItems.map((item) => {
                    const isActive = isSidebarPathActive(location, item.path);
                    return (
                      <SidebarMenuItem key={item.path}>
                        <SidebarMenuButton
                          asChild
                          isActive={isActive}
                          tooltip={item.label}
                          className={cn(
                            "h-10 transition-all font-normal",
                            isActive &&
                              "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground data-[active=true]:bg-primary data-[active=true]:text-primary-foreground [&>svg]:text-primary-foreground"
                          )}
                        >
                          <Link href={item.path}>
                            <item.icon className={`h-4 w-4 ${isActive ? "" : "text-purple-400"}`} />
                            <span>{item.label}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </>
              ) : null}
            </SidebarMenu>
          </SidebarContent>

          <SidebarFooter className="p-3">
            {sidebarV2 ? (
              <SidebarMenu className="border-b border-sidebar-border pb-2">
                <SidebarV2Link
                  item={{ icon: Settings, label: "Settings", path: SETTINGS_PATH }}
                  isActive={isItemActive(SETTINGS_PATH)}
                />
              </SidebarMenu>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-3 rounded-lg px-1 py-1 hover:bg-accent/50 transition-colors w-full text-left group-data-[collapsible=icon]:justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Avatar className="h-9 w-9 border shrink-0">
                    <AvatarFallback className="text-xs font-medium bg-primary/10 text-primary">
                      {user?.name?.charAt(0).toUpperCase() || "U"}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0 group-data-[collapsible=icon]:hidden">
                    <p className="text-sm font-medium truncate leading-none text-foreground">
                      {user?.name || "-"}
                    </p>
                    <p className="text-xs text-muted-foreground truncate mt-1.5">
                      {sidebarV2 ? accountSubtitle(nicheLabel) ?? user?.email ?? "-" : user?.email || "-"}
                    </p>
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {switchable ? (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <Sun className="mr-2 h-4 w-4" />
                      Appearance
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-44">
                      <DropdownMenuRadioGroup
                        value={themePreference}
                        onValueChange={(v: string) =>
                          setThemePreference(v as ThemePreference)
                        }
                      >
                        <DropdownMenuRadioItem value="system">
                          Use system setting
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="light">Light (beta)</DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="dark">
                          Dark
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ) : null}
                {switchable ? <DropdownMenuSeparator /> : null}
                {sidebarV2 ? (
                  <>
                    <DropdownMenuItem asChild className="cursor-pointer">
                      <Link href="/billing">
                        <CreditCard className="mr-2 h-4 w-4" />
                        <span>Billing</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                ) : null}
                <DropdownMenuItem
                  onClick={() => {
                    void logout();
                  }}
                  className="cursor-pointer text-destructive focus:text-destructive"
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Sign out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarFooter>
        </Sidebar>
        <div
          className={`absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-primary/20 transition-colors ${isCollapsed ? "hidden" : ""}`}
          onMouseDown={() => {
            if (isCollapsed) return;
            setIsResizing(true);
          }}
          style={{ zIndex: 50 }}
        />
      </div>

      <SidebarInset>
        {isMobile && (
          <div className="sticky top-0 z-40 flex min-h-mobile-header items-center justify-between border-b bg-background/95 px-2 pt-safe backdrop-blur supports-[backdrop-filter]:backdrop-blur">
            <div className="flex items-center gap-2">
              <SidebarTrigger className="h-9 w-9 rounded-lg bg-background" />
              <div className="flex items-center gap-3">
                <div className="flex flex-col gap-1">
                  <span className="tracking-tight text-foreground">
                    {activeMenuItem?.label ?? "Menu"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
        <main className="flex-1 p-4 pb-safe-main px-safe md:p-6 md:pb-6">
          <PwaInstallBanner />
          {children}
        </main>
      </SidebarInset>
    </>
  );
}
