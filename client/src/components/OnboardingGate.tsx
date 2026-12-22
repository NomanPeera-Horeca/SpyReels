import { useAuth } from "@/_core/hooks/useAuth";
import { AppRecoveryScreen } from "@/components/recovery/AppRecoveryScreen";
import { PENDING_INVITATION_KEY } from "@/pages/AcceptInvitation";
import { FEATURE_LAUNCH_DATE_ISO } from "@/data/onboardingNiches";
import { trpc } from "@/lib/trpc";
import { classifyServerQuery } from "@/lib/recovery/classifyServerQuery";
import { retryRead } from "@/lib/recovery/guards";
import { useRecoveryBound } from "@/lib/recovery/useRecoveryBound";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { parseResearchIntent } from "@shared/researchIntent";
import { stashResearchHandleForAfterAuth } from "@/lib/researchPendingHandle";
import { rememberEntryPlatform } from "@/lib/entryPlatform";
import { deferOnboardingNow } from "@/lib/creatorFirst";
import { useExperienceAccess } from "@/lib/experienceAccess";
import { noteSavedProgress, PAGE_LOADED_AT, useFirstVisitFlag } from "@/lib/firstVisit";
import { enteredBeforeThisVisit } from "@shared/firstVisitEntry";
import {
  decideOnboardingAccess,
  hasLegacyOnboardingProgress,
  hasSavedOnboardingProgress,
  isDefaultAppEntry,
} from "@shared/onboardingAccess";

const FEATURE_LAUNCH_DATE = new Date(FEATURE_LAUNCH_DATE_ISO);

function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function GateTimeoutFallback() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-muted-foreground">
        This is taking longer than expected.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-md bg-primary px-4 py-2 text-primary-foreground"
      >
        Retry
      </button>
    </div>
  );
}

export default function OnboardingGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, loading, refresh } = useAuth();
  const [location, setLocation] = useLocation();
  const [showTimeoutFallback, setShowTimeoutFallback] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const utils = trpc.useUtils();
  const { ready: experienceReady, access } = useExperienceAccess();
  const didMarkEntered = useRef(false);

  const createdAt = toDate(user?.createdAt);
  const isPostLaunchUser =
    Boolean(user) && Boolean(createdAt) && createdAt!.getTime() > FEATURE_LAUNCH_DATE.getTime();

  // Completed and skipped stay on the legacy user row. Refetch so another
  // tab finishing setup is seen. This read does not start analysis.
  const onboardingStateQuery = trpc.onboarding.getState.useQuery(undefined, {
    enabled: Boolean(user) && isPostLaunchUser,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: (failureCount, error) => {
      const httpStatus = (error as { data?: { httpStatus?: number } })?.data
        ?.httpStatus;
      if (httpStatus === 401 || httpStatus === 403) return false;
      return failureCount < 2;
    },
    retryDelay: (attemptIndex) => Math.min(500 * 2 ** attemptIndex, 2000),
  });

  const legacy = onboardingStateQuery.data;
  const completed = Boolean(legacy?.onboardingCompletedAt);
  const skipped = Boolean(legacy?.onboardingSkippedAt);
  const entered = Boolean(legacy?.onboardingEnteredAt);
  const legacyProgress = hasLegacyOnboardingProgress(
    legacy
      ? {
          businessDescription: legacy.businessDescription,
          nicheCount: legacy.selectedNicheSlugs?.length ?? 0,
          hasCreator:
            Array.isArray(legacy.selectedCreatorHandles) &&
            legacy.selectedCreatorHandles.length > 0,
        }
      : null
  );
  const legacyKnown = Boolean(legacy) || onboardingStateQuery.isError;
  const mightBeFirst =
    Boolean(user) &&
    isPostLaunchUser &&
    isDefaultAppEntry(location) &&
    !completed &&
    !skipped &&
    !entered &&
    !legacyProgress;
  const firstSignupCandidate =
    mightBeFirst &&
    !loading &&
    experienceReady &&
    legacyKnown &&
    !onboardingStateQuery.isError;

  // First visit (Figma page 26, switch FIRST_VISIT_FAST_ENTRY): read saved v2
  // progress in the same batch as the checks above instead of after them, and
  // hand it to the reads below (and to onboarding) so nobody waits twice.
  const firstVisitFlag = useFirstVisitFlag();
  const entryStateQuery = trpc.onboardingV2.entryState.useQuery(undefined, {
    enabled:
      firstVisitFlag === true &&
      Boolean(user) &&
      isPostLaunchUser &&
      (isDefaultAppEntry(location) || location === "/onboarding"),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  useEffect(() => {
    const early = entryStateQuery.data;
    if (!early || utils.onboardingV2.getState.getData()) return;
    utils.onboardingV2.getState.setData(undefined, early);
  }, [entryStateQuery.data, utils]);

  // Saved v2 progress is read only when a first signup on a default entry is still possible.
  const progressQuery = trpc.onboardingV2.getState.useQuery(undefined, {
    enabled: firstSignupCandidate && access.onboarding === "v2",
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: (failureCount, error) => {
      const httpStatus = (error as { data?: { httpStatus?: number } })?.data?.httpStatus;
      if (httpStatus === 401 || httpStatus === 403) return false;
      return failureCount < 1;
    },
  });

  const v2Pending =
    firstSignupCandidate &&
    access.onboarding === "v2" &&
    !progressQuery.data &&
    (progressQuery.isLoading || progressQuery.isFetching) &&
    !progressQuery.isError;
  const entryWaiting =
    mightBeFirst &&
    !onboardingStateQuery.isError &&
    (!experienceReady || !legacyKnown || v2Pending);
  const entryTimedOut = useRecoveryBound(entryWaiting, retryKey);

  const saved = progressQuery.data;
  const savedProgress = hasSavedOnboardingProgress(
    saved
      ? {
          profileConfirmed: Boolean(saved.profile && saved.profile.status !== "pending_confirmation"),
          hasAnswers: Boolean(saved.answers.primaryUseCase || saved.answers.attributionResolved),
          hasItems: saved.items.length > 0,
          resumeStep: saved.resumeStep,
        }
      : null
  );

  // "Restoring your progress" is shown only once the server proves something
  // was saved before this visit (entered earlier, or saved answers).
  const leftSomething =
    Boolean(legacy) &&
    (enteredBeforeThisVisit(legacy?.onboardingEnteredAt, PAGE_LOADED_AT) || legacyProgress);
  useEffect(() => {
    if (leftSomething || savedProgress) noteSavedProgress();
  }, [leftSomething, savedProgress]);

  const wouldGuide =
    experienceReady &&
    legacyKnown &&
    !v2Pending &&
    decideOnboardingAccess({
      isPostLaunchUser,
      completed,
      skipped,
      hasSavedProgress: legacyProgress || savedProgress,
      entered,
      progressUnreadable: onboardingStateQuery.isError || progressQuery.isError || entryTimedOut,
      pathname: location,
    }) === "guide";
  // Creator first (Figma page 18, D): someone who signed up with a creator
  // picked sees that creator now; setup waits for this visit (banner asks).
  const deferForCreator = useMemo(
    () =>
      wouldGuide
        ? deferOnboardingNow({ creatorFirst: access.creatorFirst, wouldGuide, pathname: location })
        : false,
    [wouldGuide, access.creatorFirst, location]
  );
  const guide = wouldGuide && !deferForCreator;

  const markEntered = trpc.onboarding.markEntered.useMutation({
    onSuccess: () => {
      utils.onboarding.getState.setData(undefined, current =>
        current ? { ...current, onboardingEnteredAt: new Date() } : current
      );
    },
  });
  const markEnteredRef = useRef(markEntered.mutate);
  markEnteredRef.current = markEntered.mutate;

  const onboardingPending =
    location === "/onboarding" &&
    (loading || (isPostLaunchUser && onboardingStateQuery.isLoading && !legacy));
  const onboardingTimedOut = useRecoveryBound(onboardingPending, retryKey);

  useEffect(() => {
    if (location !== "/onboarding" || loading || !user) return;
    if (legacy?.onboardingEnteredAt || didMarkEntered.current) return;
    didMarkEntered.current = true;
    markEnteredRef.current(undefined, {
      onError: () => {
        didMarkEntered.current = false;
      },
    });
  }, [location, loading, user, legacy?.onboardingEnteredAt]);

  useEffect(() => {
    if (!loading) {
      setShowTimeoutFallback(false);
      return;
    }
    const timer = setTimeout(() => setShowTimeoutFallback(true), 8000);
    return () => clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    if (loading || !user) return;
    if (location.startsWith("/invitations/accept")) return;

    let pending: string | null = null;
    try {
      pending = sessionStorage.getItem(PENDING_INVITATION_KEY);
    } catch {
      pending = null;
    }
    const trimmed = pending?.trim();
    if (!trimmed) return;

    try {
      sessionStorage.removeItem(PENDING_INVITATION_KEY);
    } catch {
      // ignore
    }
    setLocation(`/invitations/accept/${encodeURIComponent(trimmed)}`, { replace: true });
  }, [loading, user, location, setLocation]);

  useEffect(() => {
    if (!guide || location === "/onboarding") return;
    try {
      if (sessionStorage.getItem(PENDING_INVITATION_KEY)?.trim()) return;
    } catch {
      // ignore
    }
    const intent = parseResearchIntent(window.location.search);
    if (intent) stashResearchHandleForAfterAuth(intent.handle, intent.autostart, intent.platform);
    // Onboarding drops the link; keep the platform it asked for (RESEARCH_PLATFORM_CARRY reads it).
    rememberEntryPlatform(window.location.search);
    setLocation("/onboarding", { replace: true });
  }, [guide, location, setLocation]);

  if (location === "/onboarding" && (onboardingPending || onboardingTimedOut)) {
    const view = classifyServerQuery({
      pending: onboardingPending,
      error: onboardingStateQuery.error,
      hasData: false,
      timedOut: onboardingTimedOut,
    });
    return (
      <AppRecoveryScreen
        view={view.kind === "ready" ? { kind: "loading" } : view}
        onRetry={() => {
          setRetryKey(key => key + 1);
          void retryRead({
            cancel: () => utils.onboarding.getState.cancel(),
            refetch: async () => {
              await refresh();
              return onboardingStateQuery.refetch();
            },
            isCurrent: () => true,
          });
        }}
      />
    );
  }

  if (isDefaultAppEntry(location) && entryWaiting && !entryTimedOut) {
    return (
      <AppRecoveryScreen
        view={{ kind: "loading" }}
        onRetry={() => {
          setRetryKey(key => key + 1);
          void retryRead({
            cancel: () => utils.onboarding.getState.cancel(),
            refetch: async () => {
              await refresh();
              return onboardingStateQuery.refetch();
            },
            isCurrent: () => true,
          });
        }}
      />
    );
  }

  if (loading && location !== "/onboarding") {
    return showTimeoutFallback ? <GateTimeoutFallback /> : null;
  }
  if (guide && location !== "/onboarding") return null;

  return <>{children}</>;
}
