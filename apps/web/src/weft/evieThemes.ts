/**
 * Which themes own Evie's brand touches. Everything Evie-specific (duck marks, greetings,
 * easter eggs, the platen typewriter) must check one of these instead of running everywhere.
 */
export const EVIE_CRAFT_THEME_ID = "evie-craft";

/**
 * Themes that show the Evie character (duck marks, greetings, easter eggs). Only the cartoon theme:
 * the craft theme is industrial skeuomorphism and keeps the stock thinking/tool icons.
 */
const EVIE_FAMILY_THEME_IDS: ReadonlySet<string> = new Set(["evie"]);

export function isEvieFamilyThemeId(themeId: string | null | undefined): boolean {
  return themeId != null && EVIE_FAMILY_THEME_IDS.has(themeId);
}

/** The theme id currently painted on the page (set by applyThemePalette). */
export function appliedThemeId(): string | null {
  if (typeof document === "undefined") return null;
  return document.documentElement.dataset.themeId ?? null;
}
