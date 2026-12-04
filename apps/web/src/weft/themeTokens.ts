export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export type PromptSuggestionStyle =
  | "stardust"
  | "botanical"
  | "dunes"
  | "halftone"
  | "blueprint"
  | "craft";

export const DEFAULT_LIGHT_ACCENT_HEX = "#6b2cf5";
export const DEFAULT_DARK_ACCENT_HEX = "#9e7cf8";
export const DEFAULT_LIGHT_ACCENT_RGB: Rgb = { r: 107, g: 44, b: 245 };
export const DEFAULT_DARK_ACCENT_RGB: Rgb = { r: 158, g: 124, b: 248 };

export const WEFT_CARET_COLOR_PROPS = [
  "--weft-caret-color",
  "--weft-tick-color",
  "--app-theme-accent",
  "--primary",
] as const;

export const WEFT_SUGGESTION_ACCENT_PROPS = [
  "--weft-suggestion-accent",
  "--weft-caret-color",
  "--weft-tick-color",
  "--app-theme-accent",
  "--primary",
] as const;

export const WEFT_SUGGESTION_SECONDARY_PROPS = ["--weft-suggestion-secondary"] as const;

const KNOWN_SUGGESTION_STYLES: ReadonlySet<string> = new Set<PromptSuggestionStyle>([
  "stardust",
  "botanical",
  "dunes",
  "halftone",
  "blueprint",
  "craft",
]);

const THEME_ID_FALLBACK_STYLE: Readonly<Record<string, PromptSuggestionStyle>> = {
  "dune-garden": "botanical",
  "dune-dunes": "dunes",
  "dune-halftone": "halftone",
  "dune-plotter-tide": "blueprint",
  "evie-craft": "craft",
  evie: "stardust",
};

let colorProbeCtx: CanvasRenderingContext2D | null | undefined;
let themeTokenEpoch = 0;
const resolvedRgbCache = new Map<string, Rgb | null>();

export function invalidateWeftThemeTokenCache(): void {
  themeTokenEpoch += 1;
  resolvedRgbCache.clear();
}

export function rgbToHex(rgb: Rgb): string {
  const clamp = (channel: number) =>
    Math.max(0, Math.min(255, Math.round(channel)))
      .toString(16)
      .padStart(2, "0");
  return `#${clamp(rgb.r)}${clamp(rgb.g)}${clamp(rgb.b)}`;
}

export function hexToRgbChannels(hex: string): string {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `${r}, ${g}, ${b}`;
}

export function parseCssColorToRgb(raw: string): Rgb | null {
  const text = raw.trim();
  if (!text || text.includes("var(")) return null;

  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(text);
  if (hex !== null) {
    const digits = hex[1]!;
    if (digits.length === 3) {
      return {
        r: Number.parseInt(digits[0]! + digits[0]!, 16),
        g: Number.parseInt(digits[1]! + digits[1]!, 16),
        b: Number.parseInt(digits[2]! + digits[2]!, 16),
      };
    }
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
    };
  }

  const rgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
      text,
    );
  if (rgb !== null) {
    if (rgb[4] !== undefined) {
      const alphaRaw = rgb[4].endsWith("%")
        ? Number.parseFloat(rgb[4]) / 100
        : Number.parseFloat(rgb[4]);
      if (!Number.isFinite(alphaRaw) || alphaRaw <= 0) return null;
    }
    return {
      r: Math.max(0, Math.min(255, Math.round(Number(rgb[1])))),
      g: Math.max(0, Math.min(255, Math.round(Number(rgb[2])))),
      b: Math.max(0, Math.min(255, Math.round(Number(rgb[3])))),
    };
  }

  if (colorProbeCtx === undefined && typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    colorProbeCtx = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!colorProbeCtx) return null;

  colorProbeCtx.clearRect(0, 0, 1, 1);
  colorProbeCtx.fillStyle = "rgba(0, 0, 0, 0)";
  colorProbeCtx.fillStyle = text;
  colorProbeCtx.beginPath();
  colorProbeCtx.rect(0, 0, 1, 1);
  colorProbeCtx.fill();
  const [r, g, b, a] = colorProbeCtx.getImageData(0, 0, 1, 1).data;
  if (a === 0 || r === undefined || g === undefined || b === undefined) return null;
  return { r, g, b };
}

/**
 * Resolves a single CSS custom property through the browser's CSS engine via a non-inherited
 * `background-color` probe attached to `:root` (so nested `var()`, `oklch()`, `color-mix()`,
 * and invalid values never inherit body text color and never trigger `document.body` observers).
 */
function probeCssPropertyToRgb(property: string): Rgb | null {
  if (typeof document === "undefined" || typeof window === "undefined") return null;
  const root = document.documentElement;
  if (!root) return null;
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.backgroundColor = `var(${property}, transparent)`;
  root.appendChild(probe);
  try {
    const computed = window.getComputedStyle(probe).backgroundColor;
    return parseCssColorToRgb(computed);
  } finally {
    probe.remove();
  }
}

export function resolveOptionalThemeColorRgb(
  properties: ReadonlyArray<string>,
  chainId: string,
): Rgb | null {
  if (typeof document === "undefined" || typeof window === "undefined") return null;
  const root = document.documentElement;
  if (!root) return null;

  try {
    const isDark = root.classList.contains("dark");
    const themeId = root.dataset.themeId ?? "";
    const rootStyle = window.getComputedStyle(root);
    const raws: string[] = [];
    let hasAnyValue = false;
    let hasUnresolvedVar = false;

    for (let i = 0; i < properties.length; i += 1) {
      const value = rootStyle.getPropertyValue(properties[i]!).trim();
      raws.push(value);
      if (value !== "") {
        hasAnyValue = true;
        if (value.includes("var(")) hasUnresolvedVar = true;
      }
    }

    if (!hasAnyValue) return null;

    const cacheKey = `${themeTokenEpoch}|${isDark ? "d" : "l"}|${themeId}|${chainId}|${raws.join("|")}`;
    if (!hasUnresolvedVar && resolvedRgbCache.has(cacheKey)) {
      return resolvedRgbCache.get(cacheKey) ?? null;
    }

    let resolved: Rgb | null = null;
    for (let i = 0; i < properties.length; i += 1) {
      const raw = raws[i]!;
      if (raw === "") continue;
      const direct = parseCssColorToRgb(raw);
      if (direct !== null) {
        resolved = direct;
        break;
      }
      const probed = probeCssPropertyToRgb(properties[i]!);
      if (probed !== null) {
        resolved = probed;
        break;
      }
    }

    if (!hasUnresolvedVar) {
      if (resolvedRgbCache.size > 64) resolvedRgbCache.clear();
      resolvedRgbCache.set(cacheKey, resolved);
    }
    return resolved;
  } catch {
    return null;
  }
}

export function resolveThemeColorRgb(
  properties: ReadonlyArray<string>,
  chainId: string,
  fallbackLight: Rgb = DEFAULT_LIGHT_ACCENT_RGB,
  fallbackDark: Rgb = DEFAULT_DARK_ACCENT_RGB,
): Rgb {
  const isDark =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  return (
    resolveOptionalThemeColorRgb(properties, chainId) ?? (isDark ? fallbackDark : fallbackLight)
  );
}

export function resolveThemeColorHex(
  properties: ReadonlyArray<string>,
  chainId: string,
  fallbackLightHex = DEFAULT_LIGHT_ACCENT_HEX,
  fallbackDarkHex = DEFAULT_DARK_ACCENT_HEX,
): string {
  const isDark =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const resolved = resolveOptionalThemeColorRgb(properties, chainId);
  if (resolved !== null) return rgbToHex(resolved);
  return isDark ? fallbackDarkHex : fallbackLightHex;
}

export function resolvePromptSuggestionStyle(): PromptSuggestionStyle {
  if (typeof document === "undefined" || typeof window === "undefined") return "stardust";
  try {
    const raw = window
      .getComputedStyle(document.documentElement)
      .getPropertyValue("--weft-suggestion-style")
      .trim()
      .replace(/^["']|["']$/g, "")
      .toLowerCase();
    if (KNOWN_SUGGESTION_STYLES.has(raw)) {
      return raw as PromptSuggestionStyle;
    }
    const themeId = document.documentElement.dataset.themeId ?? "";
    return THEME_ID_FALLBACK_STYLE[themeId] ?? "stardust";
  } catch {
    return "stardust";
  }
}

export function resolveThemeNumberToken(
  property: string,
  fallback: number,
  min = 0,
  max = 2,
): number {
  if (typeof document === "undefined" || typeof window === "undefined") return fallback;
  try {
    const raw = window.getComputedStyle(document.documentElement).getPropertyValue(property).trim();
    if (!raw) return fallback;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, parsed));
  } catch {
    return fallback;
  }
}

function isHeadStyleMutation(records: ReadonlyArray<MutationRecord>): boolean {
  for (const record of records) {
    if (record.type === "characterData") {
      const parent = record.target.parentElement;
      if (parent && parent.tagName === "STYLE") return true;
      continue;
    }
    if (record.type === "childList") {
      if (record.target instanceof HTMLElement && record.target.tagName === "STYLE") {
        return true;
      }
      for (const node of record.addedNodes) {
        if (
          node instanceof HTMLElement &&
          (node.tagName === "STYLE" ||
            (node.tagName === "LINK" && node.getAttribute("rel") === "stylesheet"))
        ) {
          return true;
        }
      }
      for (const node of record.removedNodes) {
        if (
          node instanceof HTMLElement &&
          (node.tagName === "STYLE" ||
            (node.tagName === "LINK" && node.getAttribute("rel") === "stylesheet"))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Watches root theme attributes (`class`, `style`, `data-theme-id`) and `<style>` / stylesheet
 * mutations in `document.head`, invalidating cached theme tokens before notifying `onChange`.
 */
export function observeWeftThemeChanges(onChange: () => void): () => void {
  if (typeof MutationObserver !== "function" || typeof document === "undefined") {
    return () => {};
  }

  const notify = () => {
    invalidateWeftThemeTokenCache();
    onChange();
  };

  const rootObserver = new MutationObserver(notify);
  if (document.documentElement) {
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme-id"],
    });
  }

  let headObserver: MutationObserver | null = null;
  if (document.head) {
    headObserver = new MutationObserver((records) => {
      if (isHeadStyleMutation(records)) {
        notify();
      }
    });
    headObserver.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  return () => {
    rootObserver.disconnect();
    headObserver?.disconnect();
  };
}
