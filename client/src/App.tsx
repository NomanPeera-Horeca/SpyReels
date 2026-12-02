import { Suspense, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UpgradeProvider } from "@/components/UpgradeSidesheet";
import OnboardingGate from "@/components/OnboardingGate";
import { Route, Switch, Redirect, useLocation, useSearch } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { isAdminPanelClient } from "@/admin/isAdminClient";
import { isDiscoveryV1Enabled } from "@/lib/featureFlags";
import { AppRecoveryScreen } from "@/components/recovery/AppRecoveryScreen";
import { useExperienceAccess } from "@/lib/experienceAccess";
import { hasResearchPendingHandle } from "@/lib/researchPendingHandle";
import {
  resolveDesktopRootView,
  resolveOnboardingVariant,
} from "@shared/homeV2FeatureFlags";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import ErrorBoundary from "./components/ErrorBoundary";
import DashboardLayout from "./components/DashboardLayout";
import MobileAppLayout from "./components/MobileAppLayout";
import { DashboardLayoutSkeleton } from "./components/DashboardLayoutSkeleton";
import { MobileAppLayoutSkeleton } from "./components/MobileAppLayoutSkeleton";
import { MobileCreateAppProvider } from "./contexts/MobileCreateAppContext";
import { isMobileCreateApp, isMobileCreateAllowedPath } from "@/lib/mobileCreateApp";
import { ThemeProvider } from "./contexts/ThemeContext";
import { RetellChatWidget } from "@/components/RetellChatWidget";
import { HelpChat } from "@/components/help/HelpChat";

const NotFound = lazyWithRetry(() => import("@/pages/NotFound"));
const OnboardingPage = lazyWithRetry(() => import("@/pages/onboarding"));
const Home = lazyWithRetry(() => import("./pages/Home"));
/** Loaded only when HOME_V2_ENABLED (+ ONBOARDING_V2_ENABLED) is on. */
const HomeV2 = lazyWithRetry(() => import("./pages/HomeV2"));
/** Loaded only when ONBOARDING_V2_ENABLED is on. */
const OnboardingV2Page = lazyWithRetry(() => import("./pages/OnboardingV2"));
const Dashboard = lazyWithRetry(() => import("./pages/Dashboard"));
const ScrapingProgress = lazyWithRetry(() => import("./pages/ScrapingProgress"));
const TikTokScrapingProgress = lazyWithRetry(() => import("./pages/TikTokScrapingProgress"));
const YouTubeScrapingProgress = lazyWithRetry(() => import("./pages/YouTubeScrapingProgress"));
const History = lazyWithRetry(() => import("./pages/History"));
const HookGenerator = lazyWithRetry(() => import("@/pages/HookGenerator"));
const BrollGenerator = lazyWithRetry(() => import("@/pages/BrollGenerator"));
const AiScriptGeneratorHubPage = lazyWithRetry(() =>
  import("@/pages/AiScriptGeneratorLanding").then((m) => ({ default: m.AiScriptGeneratorHubPage }))
);
const TikTokScriptGeneratorPage = lazyWithRetry(() =>
  import("@/pages/AiScriptGeneratorLanding").then((m) => ({ default: m.TikTokScriptGeneratorPage }))
);
const InstagramReelsScriptGeneratorPage = lazyWithRetry(() =>
  import("@/pages/AiScriptGeneratorLanding").then((m) => ({
    default: m.InstagramReelsScriptGeneratorPage,
  }))
);
const InstagramTranscriptGeneratorPage = lazyWithRetry(() =>
  import("@/pages/TranscriptGeneratorLanding").then((m) => ({
    default: m.InstagramTranscriptGeneratorPage,
  }))
);
const TikTokTranscriptGeneratorPage = lazyWithRetry(() =>
  import("@/pages/TranscriptGeneratorLanding").then((m) => ({
    default: m.TikTokTranscriptGeneratorPage,
  }))
);
const YouTubeShortsTranscriptPage = lazyWithRetry(() =>
  import("@/pages/TranscriptGeneratorLanding").then((m) => ({
    default: m.YouTubeShortsTranscriptPage,
  }))
);
const YouTubeTranscriptGeneratorPage = lazyWithRetry(() =>
  import("@/pages/TranscriptGeneratorLanding").then((m) => ({
    default: m.YouTubeTranscriptGeneratorPage,
  }))
);
const FreeTools = lazyWithRetry(() => import("./pages/FreeTools"));
const SavedReels = lazyWithRetry(() => import("./pages/SavedPage"));
const ViralPosts = lazyWithRetry(() => import("./pages/ViralPosts"));
const MyScripts = lazyWithRetry(() => import("./pages/MyScripts"));
const ScriptEditor = lazyWithRetry(() => import("./pages/ScriptEditor"));
const RemakeScriptWorkspace = lazyWithRetry(() => import("./pages/RemakeScriptWorkspace"));
const Settings = lazyWithRetry(() => import("./pages/Settings"));
const WorkspaceSettings = lazyWithRetry(() => import("./pages/WorkspaceSettings"));
const Pricing = lazyWithRetry(() => import("./pages/Pricing"));
const Billing = lazyWithRetry(() => import("./pages/Billing"));
const TermsOfService = lazyWithRetry(() => import("./pages/TermsOfService"));
const PrivacyPolicy = lazyWithRetry(() => import("./pages/PrivacyPolicy"));
const Contact = lazyWithRetry(() => import("./pages/Contact"));
const Affiliate = lazyWithRetry(() => import("./pages/Affiliate"));
const About = lazyWithRetry(() => import("./pages/About"));
const ViralReelFinder = lazyWithRetry(() => import("./pages/ViralReelFinder"));
const TikTokViralVideoFinder = lazyWithRetry(() => import("./pages/TikTokViralVideoFinder"));
const YouTubeShortsViralFinder = lazyWithRetry(() => import("./pages/YouTubeShortsViralFinder"));
const ThirtyDayContentPlanFeature = lazyWithRetry(() => import("./pages/ThirtyDayContentPlanFeature"));
const AiPersonalBrandCoachFeature = lazyWithRetry(() => import("./pages/AiPersonalBrandCoachFeature"));
const BlogList = lazyWithRetry(() => import("./pages/BlogList"));
const BlogPost = lazyWithRetry(() => import("./pages/BlogPost"));
const BlogEditor = lazyWithRetry(() => import("./pages/BlogEditor"));
const Extension = lazyWithRetry(() => import("./pages/Extension"));
const CollectedReels = lazyWithRetry(() => import("./pages/SavedPage").then((m) => ({ default: m.CollectedPage })));
const Discovery = lazyWithRetry(() => import("./pages/Discovery"));
const CreatorDiscovery = lazyWithRetry(() => import("./pages/CreatorDiscovery"));
const ViralityDiagnostic = lazyWithRetry(() => import("./pages/ViralityDiagnostic"));
// Idea to Script paused: keep page file, route redirects to /studio
// const IdeaToScript = lazyWithRetry(() => import("./pages/IdeaToScript"));
const ThirtyDayPlan = lazyWithRetry(() => import("./pages/ThirtyDayPlan"));
const AiCoach = lazyWithRetry(() => import("./pages/AiCoach"));
const CarouselLibrary = lazyWithRetry(() => import("./pages/CarouselLibrary"));
const Carousels = lazyWithRetry(() => import("./pages/Carousels"));
/** Focused Carousel editor. Full-bleed, no DashboardLayout. */
const CarouselEditor = lazyWithRetry(() => import("./pages/CarouselEditor"));
/** Legacy /carousel-studio redirect into the Carousels product. */
const CarouselStudio = lazyWithRetry(() => import("./pages/CarouselStudio"));
const BrollLibrary = lazyWithRetry(() => import("./pages/BrollLibrary"));
const PasteScript = lazyWithRetry(() => import("./pages/PasteScript"));
const Interests = lazyWithRetry(() => import("./pages/Interests"));
const AdminEntry = lazyWithRetry(() => import("./admin/AdminEntry"));
const ResetPassword = lazyWithRetry(() => import("./pages/ResetPassword"));
const AcceptInvitation = lazyWithRetry(() => import("./pages/AcceptInvitation"));
const PublicScriptView = lazyWithRetry(() => import("./pages/PublicScriptView"));

/** Dev-only onboarding v2 screen preview (fixtures). Not routed in production builds. */
const DevOnboardingV2Preview = import.meta.env.DEV
  ? lazyWithRetry(() => import("./pages/DevOnboardingV2Preview"))
  : () => null;
/** Dev-only Home v2 preview (real page, fixture data link). Not routed in production builds. */
const DevHomeV2Preview = import.meta.env.DEV
  ? lazyWithRetry(() => import("./pages/DevHomeV2Preview"))
  : () => null;
/** THROWAWAY: carousel layout preview. Remove with DevCarouselPreview page. */
const DevCarouselPreview = lazyWithRetry(() => import("./pages/DevCarouselPreview"));
/** THROWAWAY: remake workspace visual proof. Remove with DevRemakeWorkspacePreview. */
const DevRemakeWorkspacePreview = lazyWithRetry(
  () => import("./pages/DevRemakeWorkspacePreview")
);
/** THROWAWAY: Viral Posts visual proof. Remove with DevViralPostsPreview. */
const DevViralPostsPreview = lazyWithRetry(
  () => import("./pages/DevViralPostsPreview")
);

const MobileMore = lazyWithRetry(() => import("./pages/MobileMore"));

function MobileCreateRouteGuard({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { ready, access } = useExperienceAccess();
  const homeV2 = access.home === "v2";
  // "/" is only decided once the server answered (Home v2 or Today).
  if (location === "/" && !ready) return null;
  if (!isMobileCreateAllowedPath(location, { homeV2 })) {
    return <Redirect to={homeV2 ? "/" : "/plan"} />;
  }
  return <>{children}</>;
}

/** Installed app fallback: Today for everyone, Home for Home v2 users. */
function MobileHomeRedirect() {
  const { ready, access } = useExperienceAccess();
  if (!ready) return null;
  return <Redirect to={access.home === "v2" ? "/" : "/plan"} />;
}

/** Installed app "/": Home v2 for Home v2 users (first tab), Today otherwise. */
function MobileRootRoute() {
  const { ready, access } = useExperienceAccess();
  if (!ready) return null;
  return access.home === "v2" ? <HomeV2 /> : <Redirect to="/plan" />;
}

/** Unpolished product surfaces: admin email only until ready for everyone. */
function AdminEmailOnly({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!isAdminPanelClient(user)) return <Redirect to="/studio" />;
  return <>{children}</>;
}

/**
 * Desktop "/" switch point. Flag off: the research page, exactly as today.
 * Flag on: Home v2, unless the visit carries research intent (saved-search
 * link, job deep link, or a handle stashed before sign-in).
 * "/research" never goes through here.
 */
function DesktopRootRoute() {
  const search = useSearch();
  const { ready, access } = useExperienceAccess();
  if (!ready) return null;
  const homeV2Enabled = access.home === "v2";
  const view = resolveDesktopRootView({
    homeV2Enabled,
    search,
    hasPendingResearchHandle: homeV2Enabled && hasResearchPendingHandle(),
  });
  return view === "home-v2" ? <HomeV2 /> : <Home />;
}

/** "/onboarding" inside the app layouts: always the current onboarding. */
function OnboardingRoute() {
  return <OnboardingPage />;
}

/**
 * Top-level "/onboarding" switch point (server decides, per user).
 * v2 renders full screen, outside the dashboard chrome, as in Figma.
 * Everyone else gets the existing layouts and the current onboarding.
 */
function OnboardingEntry() {
  const { ready, access, retry } = useExperienceAccess();
  if (!ready) {
    return <AppRecoveryScreen view={{ kind: "loading" }} onRetry={retry} />;
  }
  const variant = resolveOnboardingVariant({
    onboardingV2Enabled: access.onboarding === "v2",
  });
  return variant === "v2" ? <OnboardingV2Page /> : <DashboardRouter />;
}

function MobileCreateRouter() {
  return (
    <MobileAppLayout>
      <Suspense fallback={<MobileAppLayoutSkeleton />}>
        <MobileCreateRouteGuard>
          <Switch>
            <Route path="/onboarding" component={OnboardingRoute} />
            <Route path="/" component={MobileRootRoute} />
            <Route path="/research" component={MobileHomeRedirect} />
            <Route path="/dashboard" component={MobileHomeRedirect} />
            <Route path="/plan" component={ThirtyDayPlan} />
            <Route path="/studio" component={AiCoach} />
            <Route path="/scripts" component={MyScripts} />
            <Route path="/scripts/:id/remake" component={RemakeScriptWorkspace} />
            <Route path="/scripts/:id" component={ScriptEditor} />
            <Route path="/ideas">{() => <Redirect to="/studio" />}</Route>
            <Route path="/more" component={MobileMore} />
            <Route path="/settings" component={Settings} />
            <Route path="/workspace/settings" component={WorkspaceSettings} />
            <Route path="/billing" component={Billing} />
            <Route component={MobileHomeRedirect} />
          </Switch>
        </MobileCreateRouteGuard>
      </Suspense>
    </MobileAppLayout>
  );
}

function DesktopDashboardRouter() {
  return (
    <DashboardLayout>
      <Suspense fallback={<DashboardLayoutSkeleton />}>
        <Switch>
          <Route path="/onboarding" component={OnboardingRoute} />
          <Route path="/" component={DesktopRootRoute} />
          <Route path="/research" component={Home} />
          <Route path="/interests" component={Interests} />
          <Route path="/scraping" component={ScrapingProgress} />
          <Route path="/tiktok-scraping" component={TikTokScrapingProgress} />
          <Route path="/youtube-scraping" component={YouTubeScrapingProgress} />
          <Route path="/dashboard" component={Dashboard} />
          <Route path="/discovery">
            {isDiscoveryV1Enabled ? <Discovery /> : <Redirect to="/dashboard" />}
          </Route>
          <Route path="/discover-creators">
            {isDiscoveryV1Enabled ? (
              <CreatorDiscovery />
            ) : (
              <Redirect to="/dashboard" />
            )}
          </Route>
          <Route path="/my-virality-report">
            <AdminEmailOnly>
              <ViralityDiagnostic />
            </AdminEmailOnly>
          </Route>
          <Route path="/viral-posts" component={ViralPosts} />
          <Route path="/saved" component={SavedReels} />
          <Route path="/scripts" component={MyScripts} />
          <Route path="/scripts/:id/remake" component={RemakeScriptWorkspace} />
          <Route path="/scripts/:id" component={ScriptEditor} />
          <Route path="/collected" component={CollectedReels} />
          <Route path="/ideas">{() => <Redirect to="/studio" />}</Route>
          <Route path="/plan" component={ThirtyDayPlan} />
          <Route path="/studio" component={AiCoach} />
          <Route path="/carousels/library">
            <AdminEmailOnly>
              <CarouselLibrary />
            </AdminEmailOnly>
          </Route>
          <Route path="/carousels">
            <AdminEmailOnly>
              <Carousels />
            </AdminEmailOnly>
          </Route>
          <Route path="/carousel-library">
            <Redirect to="/carousels/library" />
          </Route>
          <Route path="/broll-library">
            <AdminEmailOnly>
              <BrollLibrary />
            </AdminEmailOnly>
          </Route>
          <Route path="/paste" component={PasteScript} />
          <Route path="/history" component={History} />
          <Route path="/settings" component={Settings} />
          <Route path="/workspace/settings" component={WorkspaceSettings} />
          <Route path="/billing" component={Billing} />
          <Route path="/admin/traffic" component={AdminEntry} />
          <Route path="/admin/script-quality" component={AdminEntry} />
          <Route path="/admin/carousel-lab" component={AdminEntry} />
          <Route path="/admin/search-lab" component={AdminEntry} />
          <Route path="/admin/blogs/:slug?" component={AdminEntry} />
          <Route path="/admin/creators/:segment?" component={AdminEntry} />
          <Route path="/admin/users/:userId" component={AdminEntry} />
          <Route path="/admin/emails" component={AdminEntry} />
          <Route path="/admin/outreach" component={AdminEntry} />
          <Route path="/admin/users" component={AdminEntry} />
          <Route path="/admin/seo/:tab?" component={AdminEntry} />
          <Route path="/admin" component={AdminEntry} />
          <Route path="/blog/new">
            <AdminEmailOnly>
              <BlogEditor />
            </AdminEmailOnly>
          </Route>
          <Route path="/blog/edit/:slug">
            <AdminEmailOnly>
              <BlogEditor />
            </AdminEmailOnly>
          </Route>
          <Route path="/404" component={NotFound} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </DashboardLayout>
  );
}

function DashboardRouter() {
  const [mobileCreate] = useState(() => isMobileCreateApp());

  return (
    <MobileCreateAppProvider active={mobileCreate}>
      {mobileCreate ? <MobileCreateRouter /> : <DesktopDashboardRouter />}
    </MobileCreateAppProvider>
  );
}

function Router() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      }
    >
      <Switch>
        {/* Public pages - no dashboard layout */}
        <Route path="/terms" component={TermsOfService} />
        <Route path="/privacy" component={PrivacyPolicy} />
        <Route path="/contact" component={Contact} />
        <Route path="/about" component={About} />
        <Route path="/affiliate" component={Affiliate} />
        <Route path="/pricing" component={Pricing} />
        <Route path="/blog" component={BlogList} />
        <Route path="/blog/:slug" component={BlogPost} />
        <Route path="/extension" component={Extension} />
        <Route path="/reset-password" component={ResetPassword} />
        <Route path="/invitations/accept/:token" component={AcceptInvitation} />
        <Route path="/s/:token" component={PublicScriptView} />
        <Route path="/free-tools" component={FreeTools} />
        <Route path="/free-tools/viral-hooks" component={HookGenerator} />
        <Route path="/free-tools/broll-generator" component={BrollGenerator} />
        <Route path="/free-tools/ai-script-generator" component={AiScriptGeneratorHubPage} />
        <Route path="/free-tools/tiktok-script-generator" component={TikTokScriptGeneratorPage} />
        <Route
          path="/free-tools/instagram-reels-script-generator"
          component={InstagramReelsScriptGeneratorPage}
        />
        <Route
          path="/free-tools/instagram-transcript-generator"
          component={InstagramTranscriptGeneratorPage}
        />
        <Route
          path="/free-tools/tiktok-transcript-generator"
          component={TikTokTranscriptGeneratorPage}
        />
        <Route
          path="/free-tools/youtube-shorts-transcript"
          component={YouTubeShortsTranscriptPage}
        />
        <Route
          path="/free-tools/youtube-transcript-generator"
          component={YouTubeTranscriptGeneratorPage}
        />
        <Route path="/free-tools/tiktok-viral-video-finder" component={TikTokViralVideoFinder} />
        <Route path="/free-tools/youtube-shorts-viral-finder" component={YouTubeShortsViralFinder} />
        {/* THROWAWAY: carousel remake visual proof. Remove with DevCarouselPreview. */}
        <Route path="/dev/carousel-preview" component={DevCarouselPreview} />
        {/* THROWAWAY: remake workspace visual proof. Remove with DevRemakeWorkspacePreview. */}
        <Route path="/dev/remake-workspace" component={DevRemakeWorkspacePreview} />
        {/* THROWAWAY: Viral Posts visual proof. Remove with DevViralPostsPreview. */}
        <Route path="/dev/viral-posts" component={DevViralPostsPreview} />
        <Route path="/features/viral-reel-finder" component={ViralReelFinder} />
        <Route path="/features/30-day-content-plan" component={ThirtyDayContentPlanFeature} />
        <Route path="/features/ai-personal-brand-coach" component={AiPersonalBrandCoachFeature} />
        <Route path="/hooks">
          {() => {
            if (typeof window !== "undefined") {
              window.location.replace("/free-tools/viral-hooks");
            }
            return null;
          }}
        </Route>
        <Route path="/features/tiktok-viral-video-finder">
          {() => {
            if (typeof window !== "undefined") {
              window.location.replace("/free-tools/tiktok-viral-video-finder");
            }
            return null;
          }}
        </Route>
        <Route path="/features/youtube-shorts-viral-finder">
          {() => {
            if (typeof window !== "undefined") {
              window.location.replace("/free-tools/youtube-shorts-viral-finder");
            }
            return null;
          }}
        </Route>
        {/* Focused Carousel editor: full-bleed, belongs to /carousels. */}
        <Route path="/carousels/new">
          <OnboardingGate>
            <AdminEmailOnly>
              <CarouselEditor />
            </AdminEmailOnly>
          </OnboardingGate>
        </Route>
        <Route path="/carousels/:remakeId/edit">
          <OnboardingGate>
            <AdminEmailOnly>
              <CarouselEditor />
            </AdminEmailOnly>
          </OnboardingGate>
        </Route>
        {/* Legacy Studio URL: redirect into the Carousels product. */}
        <Route path="/carousel-studio">
          <OnboardingGate>
            <AdminEmailOnly>
              <CarouselStudio />
            </AdminEmailOnly>
          </OnboardingGate>
        </Route>
        {import.meta.env.DEV ? (
          <Route path="/dev/onboarding-v2" component={DevOnboardingV2Preview} />
        ) : null}
        {import.meta.env.DEV ? <Route path="/dev/home-v2" component={DevHomeV2Preview} /> : null}
        <Route path="/onboarding">
          <OnboardingGate>
            <OnboardingEntry />
          </OnboardingGate>
        </Route>
        {/* Everything else goes through DashboardLayout (which shows landing page if not auth'd) */}
        <Route>
          <OnboardingGate>
            <DashboardRouter />
          </OnboardingGate>
        </Route>
      </Switch>
    </Suspense>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark" switchable={true}>
        <TooltipProvider>
          <UpgradeProvider>
            <Toaster richColors />
            <Router />
            <RetellChatWidget />
            <HelpChat />
          </UpgradeProvider>
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
