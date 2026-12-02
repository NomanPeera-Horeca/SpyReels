/**
 * "Finish setup" banner for people who saw their creator before setup
 * (Figma page 18, section D, approved 2026-12-02).
 */
import { useState } from "react";
import { useLocation } from "wouter";
import { usePostHog } from "@posthog/react";
import { Button } from "@/components/ui/button";
import { hideFinishSetupBanner, isFinishSetupBannerHidden, readOnboardingDeferred } from "@/lib/creatorFirst";

export function FinishSetupBanner() {
  const [, setLocation] = useLocation();
  const posthog = usePostHog();
  const [hidden, setHidden] = useState(() => isFinishSetupBannerHidden());
  const deferred = readOnboardingDeferred();
  if (!deferred || hidden) return null;
  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-primary/25 bg-primary/[0.06] px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4"
      data-testid="finish-setup-banner"
    >
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold text-foreground">
          Welcome! Here are @{deferred.handle}’s top videos.
        </p>
        <p className="text-[13px] text-muted-foreground">
          Finish setting up (about 2 minutes) and we’ll find viral videos for your niche every day.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          size="sm"
          onClick={() => {
            posthog?.capture("creator_first_finish_setup_clicked");
            setLocation("/onboarding");
          }}
        >
          Finish setup
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            posthog?.capture("creator_first_setup_later");
            hideFinishSetupBanner();
            setHidden(true);
          }}
        >
          Later
        </Button>
      </div>
    </div>
  );
}
