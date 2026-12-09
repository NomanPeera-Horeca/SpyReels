import { OnboardingShell } from "@/design-system/OnboardingShell";
import "@/design-system/tokens.css";
import { FIRST_VISIT_OUTLINE_DELAY_MS } from "@shared/firstVisitEntry";
import { usePostHog } from "posthog-js/react";
import { useEffect, useState } from "react";
import styles from "./FirstVisitOutline.module.css";

let outlineTracked = false;

/**
 * Quiet grey outline of the next page (Figma page 26). No words and no
 * spinner text. Nothing at all for the first FIRST_VISIT_OUTLINE_DELAY_MS,
 * so a fast load goes straight to the page.
 */
export function FirstVisitOutline() {
  const posthog = usePostHog();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), FIRST_VISIT_OUTLINE_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!visible || outlineTracked) return;
    outlineTracked = true;
    posthog?.capture("first_visit_outline_shown", {
      path: typeof window === "undefined" ? null : window.location.pathname,
    });
  }, [visible, posthog]);

  return (
    <OnboardingShell
      testId="first-visit-outline"
      actions={visible ? <div className={styles.actions}><span className={styles.button} /></div> : <span />}
      mobileActions={visible ? <div className={styles.actions}><span className={styles.button} /></div> : <span />}
    >
      <div
        className={[styles.stack, visible ? styles.visible : ""].join(" ")}
        role="status"
        aria-busy="true"
        aria-label="Loading"
      >
        {visible ? (
          <>
            <span className={[styles.block, styles.eyebrow].join(" ")} />
            <span className={[styles.block, styles.title].join(" ")} />
            <span className={[styles.block, styles.titleShort].join(" ")} />
            <span className={[styles.block, styles.line].join(" ")} />
            <span className={[styles.block, styles.lineShort].join(" ")} />
            <div className={styles.chips}>
              <span className={[styles.block, styles.chip].join(" ")} />
              <span className={[styles.block, styles.chip].join(" ")} />
              <span className={[styles.block, styles.chip].join(" ")} />
              <span className={[styles.block, styles.chip].join(" ")} />
            </div>
            <span className={[styles.block, styles.card].join(" ")} />
          </>
        ) : null}
      </div>
    </OnboardingShell>
  );
}
