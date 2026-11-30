import { useTheme } from "../hooks/useTheme";
import { resolveThemeHalf } from "../themePalette";

export function useIsEvieTheme() {
  const { theme, themeHalves, resolvedTheme } = useTheme();
  return resolveThemeHalf(theme, themeHalves, resolvedTheme) === "evie";
}
