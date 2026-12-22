/**
 * Header "Start free" link that keeps the platform of the page it was clicked
 * on (RESEARCH_PLATFORM_CARRY, off by default; NEXT_PUBLIC_RESEARCH_PLATFORM_CARRY
 * at build time). On the YouTube Shorts finder the header sent people to plain
 * /research, so after sign-up research opened on Instagram (Dec 18 replay).
 */
export const DEFAULT_SIGNUP_HREF = "/?auth=signup&returnTo=%2Fresearch";

export function platformForPath(pathname: string | null | undefined): "tiktok" | "youtube" | null {
  const p = (pathname ?? "").toLowerCase();
  if (!p.startsWith("/free-tools/")) return null;
  if (p.includes("youtube")) return "youtube";
  if (p.includes("tiktok")) return "tiktok";
  return null;
}

export function signupHrefForPath(pathname: string | null | undefined, carryOn: boolean): string {
  const platform = carryOn ? platformForPath(pathname) : null;
  if (!platform) return DEFAULT_SIGNUP_HREF;
  return `/?auth=signup&returnTo=${encodeURIComponent(`/research?platform=${platform}`)}`;
}

export function researchPlatformCarryBuildFlag(): boolean {
  return /^(1|true|on|yes)$/i.test((process.env.NEXT_PUBLIC_RESEARCH_PLATFORM_CARRY ?? "").trim());
}
