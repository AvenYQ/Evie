import { useTheme } from "../hooks/useTheme";
import { resolveThemeHalf } from "../themePalette";
import { isEvieFamilyThemeId } from "./evieThemes";

export function useIsEvieTheme() {
  const { theme, themeHalves, resolvedTheme } = useTheme();
  return isEvieFamilyThemeId(resolveThemeHalf(theme, themeHalves, resolvedTheme));
}
