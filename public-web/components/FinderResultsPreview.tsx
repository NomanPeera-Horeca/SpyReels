"use client";

import type { ReactNode } from "react";
import { ResultCard, type ResultCardData } from "./ResultCard";
import styles from "./FinderResultsPreview.module.css";

/** Real creator results before sign-up (Figma page 23, "#1"). */
export type FinderPreviewGate = {
  totalCount: number;
  /** "Reels", "TikToks" or "Shorts" */
  noun: string;
  locked: Array<{ id: string; thumbnailUrl: string | null }>;
  onSeeAll: () => void;
};

type FinderResultsPreviewProps = {
  id?: string;
  handle: string;
  results: ResultCardData[];
  platformLabel: string;
  platformMark: ReactNode;
  loading?: boolean;
  error?: string | null;
  onRemake: (data: ResultCardData) => void;
  gate?: FinderPreviewGate | null;
  loadingLabel?: string;
};

export function FinderResultsPreview({
  id,
  handle,
  results,
  platformLabel,
  platformMark,
  loading = false,
  error = null,
  onRemake,
  gate = null,
  loadingLabel = "Loading results…",
}: FinderResultsPreviewProps) {
  const cleanHandle = handle.replace(/^@/, "");
  if (gate && !loading && results.length) {
    const more = Math.max(0, gate.totalCount - results.length);
    return (
      <section
        id={id}
        className={styles.panel}
        data-testid="finder-results-preview"
        aria-label={`@${cleanHandle}'s top viral ${gate.noun}`}
      >
        <header className={styles.header}>
          <strong>
            @{cleanHandle}&apos;s top viral {gate.noun}
          </strong>
          <small>
            {results.length} of {gate.totalCount} found
          </small>
        </header>
        <div className={`${styles.results} ${styles.resultsGated}`} data-testid="finder-results-row">
          {results.map((result) => (
            <ResultCard
              key={result.id}
              data={result}
              platformLabel={platformLabel}
              platformMark={platformMark}
              onRemake={onRemake}
            />
          ))}
          {gate.locked.map((item) => (
            <div className={styles.lockedTile} key={item.id} aria-hidden="true">
              {item.thumbnailUrl ? (
                <img src={item.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
              ) : null}
            </div>
          ))}
          <div className={styles.gateCard} data-testid="finder-preview-gate">
            <strong>
              {more > 0
                ? `${more} more viral ${gate.noun} from @${cleanHandle}`
                : `Remake @${cleanHandle}'s viral ${gate.noun}`}
            </strong>
            <p>Sign up free to see them all and remake any one in your voice.</p>
            <button type="button" className={styles.gateButton} onClick={gate.onSeeAll}>
              See all {gate.totalCount} free →
            </button>
            <small>No credit card · takes 10 seconds</small>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      id={id}
      className={styles.panel}
      data-testid="finder-results-preview"
      aria-label="Interactive Viral Finder product example"
    >
      <header className={styles.header}>
        <small>Interactive example</small>
        <strong>@{handle.replace(/^@/, "")}</strong>
      </header>

      {loading ? (
        <div className={styles.state}>{loadingLabel}</div>
      ) : error ? (
        <div className={styles.state}>The interactive example is unavailable right now.</div>
      ) : results.length ? (
        <div className={styles.viewport}>
          <div className={styles.results} data-testid="finder-results-row">
            {results.slice(0, 4).map((result) => (
              <ResultCard
                key={result.id}
                data={result}
                platformLabel={platformLabel}
                platformMark={platformMark}
                onRemake={onRemake}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.state}>No public results are available right now.</div>
      )}
    </section>
  );
}
