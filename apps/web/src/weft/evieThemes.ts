/**
 * Which themes own Evie's brand touches. Everything Evie-specific (duck marks, greetings,
 * easter eggs) must check one of these instead of running everywhere.
 */
export const EVIE_CRAFT_THEME_ID = "evie-craft";

/**
 * Themes that show the Evie character (duck marks, greetings, easter eggs). Only the cartoon theme:
 * the craft theme is industrial skeuomorphism and keeps the stock thinking/tool icons.
 */
const EVIE_FAMILY_THEME_IDS: ReadonlySet<string> = new Set(["evie"]);
const T3_DEFAULT_THEME_PREFERENCES: ReadonlySet<string> = new Set(["light", "dark", "system"]);

export function isEvieFamilyThemeId(themeId: string | null | undefined): boolean {
  return themeId != null && EVIE_FAMILY_THEME_IDS.has(themeId);
}

/**
 * True when the active theme is the stock T3 Code theme (no custom/named theme id applied).
 * Accepts either a painted `data-theme-id` (null/empty) or a ThemePreference ("light"|"dark"|"system").
 */
export function isT3DefaultThemeId(themeId: string | null | undefined): boolean {
  return themeId == null || themeId === "" || T3_DEFAULT_THEME_PREFERENCES.has(themeId);
}

/** The theme id currently painted on the page (set by applyThemePalette). */
export function appliedThemeId(): string | null {
  if (typeof document === "undefined") return null;
  const raw = document.documentElement.dataset.themeId;
  return raw !== undefined && raw !== "" ? raw : null;
}
