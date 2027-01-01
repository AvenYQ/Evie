import { useSyncExternalStore } from "react";

import { useTheme } from "../hooks/useTheme";
import { resolveThemeHalf } from "../themePalette";
import { appliedThemeId, isEvieFamilyThemeId, isT3DefaultThemeId } from "./evieThemes";
import { observeWeftThemeChanges } from "./themeTokens";

export function useIsEvieTheme() {
  const { theme, themeHalves, resolvedTheme } = useTheme();
  const domThemeId = useSyncExternalStore(observeWeftThemeChanges, appliedThemeId, () => null);
  if (domThemeId !== null) {
    return isEvieFamilyThemeId(domThemeId);
  }
  return isEvieFamilyThemeId(resolveThemeHalf(theme, themeHalves, resolvedTheme));
}

/**
 * Reactive check for the stock T3 Code theme (light / dark / system without a named palette).
 * Also observes `data-theme-id` mutations so live theme previews and DOM-driven tests stay in sync.
 */
export function useIsT3DefaultTheme() {
  const { theme, themeHalves, resolvedTheme } = useTheme();
  const domThemeId = useSyncExternalStore(observeWeftThemeChanges, appliedThemeId, () => null);
  if (domThemeId !== null) {
    return false;
  }
  return isT3DefaultThemeId(resolveThemeHalf(theme, themeHalves, resolvedTheme));
}
