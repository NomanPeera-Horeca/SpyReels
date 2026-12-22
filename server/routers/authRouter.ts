import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import { publicProcedure, router } from "../_core/trpc";
import { parseFirstVisitFlag } from "@shared/firstVisitEntry";
import { funnelClientFlags } from "@shared/funnelFixFlags";

export const authRouter = router({
  me: publicProcedure.query((opts) => opts.ctx.user),
  /** Runtime UI switches the app needs before any other read. No user data. */
  clientFlags: publicProcedure.query(() => ({
    firstVisitFastEntry: parseFirstVisitFlag(process.env.FIRST_VISIT_FAST_ENTRY),
    ...funnelClientFlags(),
  })),
  logout: publicProcedure.mutation(({ ctx }) => {
    const cookieOptions = getSessionCookieOptions(ctx.req);
    ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
    return { success: true } as const;
  }),
});