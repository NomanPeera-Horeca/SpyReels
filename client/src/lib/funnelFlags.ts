import { trpc } from "@/lib/trpc";

/**
 * Runtime funnel-fix switches from the server (see shared/funnelFixFlags.ts).
 * Off while loading and on error, so a failed read keeps today's behaviour.
 */
export function useFunnelFlags(): { previewPlayIosFix: boolean; researchPlatformCarry: boolean } {
  const query = trpc.auth.clientFlags.useQuery(undefined, {
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  return {
    previewPlayIosFix: query.data?.previewPlayIosFix === true,
    researchPlatformCarry: query.data?.researchPlatformCarry === true,
  };
}
