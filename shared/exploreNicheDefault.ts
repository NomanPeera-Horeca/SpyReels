import { inferNicheFromText } from "./creatorContextInference";

/**
 * Which "Popular in" niche Explore creators starts on. The niche confirmed in
 * the new onboarding comes first (it never fills the old selectedNicheSlugs),
 * then the old onboarding picks. Only niches the list actually has count;
 * otherwise "all".
 */
export function defaultExploreNicheSlug(input: {
  activeNicheLabel?: string | null;
  selectedNicheSlugs?: string[] | null;
  availableSlugs: string[];
}): string {
  const available = new Set(input.availableSlugs);
  const label = input.activeNicheLabel?.trim();
  const inferred = label ? inferNicheFromText(label)?.slug : undefined;
  const candidates = [inferred, ...(input.selectedNicheSlugs ?? [])];
  return candidates.find((slug): slug is string => Boolean(slug) && available.has(slug as string)) ?? "all";
}
