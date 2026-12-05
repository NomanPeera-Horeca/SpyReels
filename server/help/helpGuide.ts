/**
 * What the Help chat knows about SpyReels (Figma page 21, approved 2026-12-02).
 *
 * Feature descriptions are written here; plan names, prices and limits are
 * read from server/stripe/products.ts so the assistant can never quote a
 * number that differs from the real plans.
 */
import { PLANS, type PlanId } from "../stripe/products";

export const HELP_GUIDE = `
SpyReels helps short-form video creators and businesses find viral videos in their niche and remake them in their own voice.

Main areas (left sidebar in the app):
- Ask Agent: an AI that writes video scripts in the user's voice (hooks, full scripts, rewrites, carousels). Anything like "write me a script / hook / caption" belongs here.
- Home: personal feed of viral videos and creators for the user's niche.
- Viral Videos: browse viral short videos (Instagram, TikTok, YouTube Shorts) by niche; play them, save them (star), or tap Remake.
- Creator Research: type any public Instagram, TikTok or YouTube creator (@username or profile link) and SpyReels collects their top videos with views, likes and how viral each one is. "My creators" lists creators already researched (refresh them any time). "Explore creators" shows ready-made creators by niche; opening one of those does not use a research.
- Saved: videos the user starred plus links they collected; open any of them later and tap Remake.
- Remake: on any video, Remake turns its hook and structure into a new script in the user's voice (uses Ask Agent). Some videos need a transcript of what is said first; the video card shows this.
- My Plan: a 30-day content plan with ideas to film.
- My Scripts: every script the user has made.
- Settings: profile, niche and interests, connected accounts (e.g. Telegram), plan and billing.

Research tips:
- A research usually takes 1 to 3 minutes; big creators can take longer. If it looks stuck for more than 10 minutes, start it again. A failed Instagram research is given back automatically; for TikTok or YouTube, offer "Talk to a person" if one failed.
- Private accounts can't be researched.
- Paste a creator's profile link or @username, not a link to a single video.

Free tools on the public website: Viral Reel Finder (Instagram), TikTok Viral Video Finder, YouTube Shorts Viral Finder, AI script generator and more. They lead into the app.
- The finders work one creator at a time: paste a public @username or profile/channel link. They have no keyword, topic or caption search.
- SpyReels has no keyword or text search anywhere, and can't find a video from words or captions someone remembers. Viral Videos is browsed by niche, not searched. Say so plainly; if they later find the creator's name, they can research that creator.

What the assistant can't do: change plans, refunds, payments, account deletion, or fix bugs. For those it offers "Talk to a person" (the team replies by phone or email, usually within 1 business day).
`.trim();

const PLAN_ORDER: PlanId[] = ["free", "starter", "pro", "business", "agency"];

/** Plan facts from the real plan config. Pure. */
export function planFactsText(): string {
  return PLAN_ORDER.map(id => {
    const p = PLANS[id];
    if (!p) return "";
    const price = p.monthlyPrice > 0 ? `$${(p.monthlyPrice / 100).toFixed(0)}/month` : "free";
    const l = p.limits;
    return `- ${p.name} (${price}): ${l.scrapesPerMonth} creator researches per month, ${l.recreatesPerMonth} remakes per month, ${l.transcriptionsPerMonth} transcripts per month.`;
  })
    .filter(Boolean)
    .join("\n");
}

/** In-app pages the assistant may link to (never anything else). */
export const HELP_ACTIONS = {
  ask_agent: { label: "Open Ask Agent", href: "/studio", signedIn: true },
  creator_research: { label: "Open Creator Research", href: "/research", signedIn: true },
  viral_videos: { label: "Open Viral Videos", href: "/viral-posts", signedIn: true },
  saved: { label: "Open Saved", href: "/saved", signedIn: true },
  my_plan: { label: "Open My Plan", href: "/plan", signedIn: true },
  my_scripts: { label: "Open My Scripts", href: "/scripts", signedIn: true },
  settings: { label: "Open Settings", href: "/settings", signedIn: true },
  billing: { label: "Open Billing", href: "/billing", signedIn: true },
  pricing: { label: "See plans", href: "/pricing", signedIn: false },
  start_free: { label: "Start free", href: "/?auth=signup", signedIn: false },
  log_in: { label: "Log in", href: "/?auth=login", signedIn: false },
  talk_to_person: { label: "Talk to a person", href: "#talk-to-a-person", signedIn: false },
} as const;

export type HelpActionKey = keyof typeof HELP_ACTIONS;

export function isHelpActionKey(key: string): key is HelpActionKey {
  return Object.prototype.hasOwnProperty.call(HELP_ACTIONS, key);
}
