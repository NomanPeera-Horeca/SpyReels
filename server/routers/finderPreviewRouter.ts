import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { publicProcedure, router } from "../_core/trpc";
import { clientIpFromRequest, isPublicIpRateLimited } from "../publicRateLimit";
import { loadCreatorPreview } from "../finderPreview/creatorPreview";

/**
 * Free finder pages: a creator's top videos before sign-up (FINDER_PREVIEW=on),
 * and whether to show the simpler sign-up box (FINDER_SIMPLE_SIGNUP=on).
 * Both off by default; when off the page keeps today's flow.
 */
export const finderPreviewRouter = router({
  creatorTopVideos: publicProcedure
    .input(
      z.object({
        platform: z.enum(["instagram", "tiktok", "youtube"]),
        handle: z.string().min(1).max(128),
      })
    )
    .query(async ({ ctx, input }) => {
      const ip = clientIpFromRequest(ctx.req);
      if (isPublicIpRateLimited(ip)) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many requests. Please try again in a minute." });
      }
      return loadCreatorPreview({ platform: input.platform, handle: input.handle, ip });
    }),
});
