import { trpc } from "@/lib/trpc";
import { useSyncExternalStore } from "react";

/**
 * First visit (Figma page 26). Remembers, for this page load only, whether the
 * server has shown that this customer already saved onboarding answers. Until
 * it has, loading waits show the quiet outline, never "Restoring your progress".
 */

/** When this page load started. Used to tell an old "entered" stamp from one made now. */
export const PAGE_LOADED_AT = Date.now();

let savedProgressSeen = false;
const listeners = new Set<() => void>();

export function noteSavedProgress(): void {
  if (savedProgressSeen) return;
  savedProgressSeen = true;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSavedProgressSeen(): boolean {
  return useSyncExternalStore(subscribe, () => savedProgressSeen, () => false);
}

/**
 * FIRST_VISIT_FAST_ENTRY, read from the server (runtime switch, no redeploy).
 * null while loading (it travels in the same batch as sign-in); false on error,
 * so a failed read keeps today's behaviour.
 */
export function useFirstVisitFlag(): boolean | null {
  const query = trpc.auth.clientFlags.useQuery(undefined, {
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  if (query.isError) return false;
  return query.data ? query.data.firstVisitFastEntry : null;
}
