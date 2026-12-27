import { useSyncExternalStore } from "react";
import {
  normalizeClockHour,
  type AtmosphereScene,
  type HolidayAtmosphereScene,
  type WindowWeather,
} from "./solarSky";

export type { AtmosphereScene, HolidayAtmosphereScene, WindowWeather };

export type ComposerWeatherMode =
  | "auto"
  | "holiday-only"
  | "off"
  | Exclude<AtmosphereScene, "none">;

export type ComposerGlowPalette = "gemini" | "aurora" | "prism" | "neon" | "theme";

export type SidebarRadarStyle = "hairline" | "mist" | "left-bar";

export type SidebarRadarTint = "monochrome" | "follow";

export type ReadingFontStyle = "workbench" | "editorial";

export const DEFAULT_CLAUDE_SERIF_FONT_STACK =
  '"Anthropic Serif", "Charter", "Iowan Old Style", Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", serif';

export const CLAUDE_SERIF_FONT_CHOICES = [
  { id: "", stack: DEFAULT_CLAUDE_SERIF_FONT_STACK },
  {
    id: "Anthropic Serif",
    stack: `"Anthropic Serif", ${DEFAULT_CLAUDE_SERIF_FONT_STACK}`,
  },
  { id: "Charter", stack: `"Charter", ${DEFAULT_CLAUDE_SERIF_FONT_STACK}` },
  {
    id: "Iowan Old Style",
    stack: `"Iowan Old Style", ${DEFAULT_CLAUDE_SERIF_FONT_STACK}`,
  },
  { id: "Georgia", stack: `Georgia, ${DEFAULT_CLAUDE_SERIF_FONT_STACK}` },
  { id: "Songti SC", stack: `"Songti SC", ${DEFAULT_CLAUDE_SERIF_FONT_STACK}` },
] as const;

export interface ResolvedWeatherCity {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly source: "auto" | "manual";
}

export interface ComposerAtmosphereConfig {
  readonly weatherMode: ComposerWeatherMode;
  readonly timeOverrideHour: number | null;
  readonly holidayOverride: boolean;
  readonly city: ResolvedWeatherCity | null;
  readonly glowEnabled: boolean;
  readonly glowPalette: ComposerGlowPalette;
  readonly glowSpeed: number;
  readonly glowThickness: number;
  readonly glowContextHorizon: boolean;
  readonly glowPreview: boolean;
  readonly sidebarRadarEnabled: boolean;
  readonly sidebarRadarStyle: SidebarRadarStyle;
  readonly sidebarRadarTint: SidebarRadarTint;
  readonly readingFontStyle: ReadingFontStyle;
  readonly claudeSerifFont: string;
}

export const MIN_COMPOSER_GLOW_SPEED = 0.15;
export const MAX_COMPOSER_GLOW_SPEED = 1.5;
export const MIN_COMPOSER_GLOW_THICKNESS = 15;
export const MAX_COMPOSER_GLOW_THICKNESS = 100;

export const DEFAULT_COMPOSER_ATMOSPHERE_CONFIG: ComposerAtmosphereConfig = {
  weatherMode: "auto",
  timeOverrideHour: null,
  holidayOverride: true,
  city: null,
  glowEnabled: true,
  glowPalette: "gemini",
  glowSpeed: 0.35,
  glowThickness: 45,
  glowContextHorizon: true,
  glowPreview: false,
  sidebarRadarEnabled: true,
  sidebarRadarStyle: "hairline",
  sidebarRadarTint: "monochrome",
  readingFontStyle: "workbench",
  claudeSerifFont: "",
};

const STORAGE_KEY = "weft:composer-atmosphere:v1";

const VALID_WEATHER_MODES: ReadonlySet<string> = new Set<ComposerWeatherMode>([
  "auto",
  "holiday-only",
  "off",
  "clear",
  "fog",
  "rain",
  "storm",
  "snow",
  "sakura",
  "autumn",
  "lunar",
  "midautumn",
]);

const LEGACY_WEATHER_MODE_ALIASES: Readonly<Record<string, ComposerWeatherMode>> = {
  sunny: "clear",
  "clear-night": "clear",
  clear_night: "clear",
  clearnight: "clear",
  night: "clear",
  cloudy: "fog",
  overcast: "fog",
  mist: "fog",
  thunderstorm: "storm",
};

const VALID_GLOW_PALETTES: ReadonlySet<string> = new Set<ComposerGlowPalette>([
  "gemini",
  "aurora",
  "prism",
  "neon",
  "theme",
]);

const VALID_RADAR_STYLES: ReadonlySet<string> = new Set<SidebarRadarStyle>([
  "hairline",
  "mist",
  "left-bar",
]);

const VALID_RADAR_TINTS: ReadonlySet<string> = new Set<SidebarRadarTint>(["monochrome", "follow"]);

const VALID_READING_FONT_STYLES: ReadonlySet<string> = new Set<ReadingFontStyle>([
  "workbench",
  "editorial",
]);

export function normalizeReadingFontStyle(value: unknown): ReadingFontStyle {
  return typeof value === "string" && VALID_READING_FONT_STYLES.has(value)
    ? (value as ReadingFontStyle)
    : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.readingFontStyle;
}

export function normalizeClaudeSerifFont(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 120);
}

export function resolveClaudeSerifFontStack(customFont: string): string {
  const trimmed = customFont.trim();
  if (!trimmed) return DEFAULT_CLAUDE_SERIF_FONT_STACK;
  const matched = CLAUDE_SERIF_FONT_CHOICES.find((choice) => choice.id === trimmed);
  if (matched) return matched.stack;
  const quoted = /^[a-zA-Z][a-zA-Z0-9-]*$/.test(trimmed)
    ? trimmed
    : `"${trimmed.replaceAll('"', "")}"`;
  return `${quoted}, ${DEFAULT_CLAUDE_SERIF_FONT_STACK}`;
}

export function syncReadingFontAttribute(style: ReadingFontStyle, claudeSerifFont = ""): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.evieReadingFont = style;
  document.documentElement.style.setProperty(
    "--evie-claude-serif-font",
    resolveClaudeSerifFontStack(claudeSerifFont),
  );
}

export function normalizeWeatherMode(value: unknown): ComposerWeatherMode {
  if (typeof value !== "string") {
    return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.weatherMode;
  }
  const normalized = value.trim().toLowerCase();
  if (VALID_WEATHER_MODES.has(normalized)) {
    return normalized as ComposerWeatherMode;
  }
  const migrated = LEGACY_WEATHER_MODE_ALIASES[normalized];
  if (migrated) {
    return migrated;
  }
  return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.weatherMode;
}

export function normalizeTimeOverrideHour(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const wrapped = normalizeClockHour(value);
  return Math.round(wrapped * 20) / 20;
}

function clampSpeed(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.glowSpeed;
  }
  const rounded = Math.round(value * 20) / 20;
  return Math.max(MIN_COMPOSER_GLOW_SPEED, Math.min(MAX_COMPOSER_GLOW_SPEED, rounded));
}

function clampThickness(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.glowThickness;
  }
  const rounded = Math.round(value / 5) * 5;
  return Math.max(MIN_COMPOSER_GLOW_THICKNESS, Math.min(MAX_COMPOSER_GLOW_THICKNESS, rounded));
}

function parseCity(value: unknown): ResolvedWeatherCity | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.name !== "string" ||
    record.name.trim() === "" ||
    typeof record.latitude !== "number" ||
    !Number.isFinite(record.latitude) ||
    typeof record.longitude !== "number" ||
    !Number.isFinite(record.longitude)
  ) {
    return null;
  }
  return {
    name: record.name.trim(),
    latitude: record.latitude,
    longitude: record.longitude,
    source: record.source === "manual" ? "manual" : "auto",
  };
}

export function parseStoredComposerAtmosphereConfig(raw: string | null): ComposerAtmosphereConfig {
  if (!raw) return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
    return {
      weatherMode: normalizeWeatherMode(parsed.weatherMode),
      timeOverrideHour: normalizeTimeOverrideHour(parsed.timeOverrideHour),
      holidayOverride:
        typeof parsed.holidayOverride === "boolean"
          ? parsed.holidayOverride
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.holidayOverride,
      city: parseCity(parsed.city),
      glowEnabled:
        typeof parsed.glowEnabled === "boolean"
          ? parsed.glowEnabled
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.glowEnabled,
      glowPalette:
        typeof parsed.glowPalette === "string" && VALID_GLOW_PALETTES.has(parsed.glowPalette)
          ? (parsed.glowPalette as ComposerGlowPalette)
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.glowPalette,
      glowSpeed: clampSpeed(parsed.glowSpeed),
      glowThickness: clampThickness(parsed.glowThickness),
      glowContextHorizon:
        typeof parsed.glowContextHorizon === "boolean"
          ? parsed.glowContextHorizon
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.glowContextHorizon,
      glowPreview:
        typeof parsed.glowPreview === "boolean"
          ? parsed.glowPreview
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.glowPreview,
      sidebarRadarEnabled:
        typeof parsed.sidebarRadarEnabled === "boolean"
          ? parsed.sidebarRadarEnabled
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.sidebarRadarEnabled,
      sidebarRadarStyle:
        typeof parsed.sidebarRadarStyle === "string" &&
        VALID_RADAR_STYLES.has(parsed.sidebarRadarStyle)
          ? (parsed.sidebarRadarStyle as SidebarRadarStyle)
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.sidebarRadarStyle,
      sidebarRadarTint:
        typeof parsed.sidebarRadarTint === "string" &&
        VALID_RADAR_TINTS.has(parsed.sidebarRadarTint)
          ? (parsed.sidebarRadarTint as SidebarRadarTint)
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.sidebarRadarTint,
      readingFontStyle: normalizeReadingFontStyle(parsed.readingFontStyle),
      claudeSerifFont: normalizeClaudeSerifFont(parsed.claudeSerifFont),
    };
  } catch {
    return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
  }
}

function readFromStorage(): ComposerAtmosphereConfig {
  if (typeof window === "undefined") return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
  try {
    return parseStoredComposerAtmosphereConfig(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
  }
}

let cachedConfig: ComposerAtmosphereConfig | null = null;
const listeners = new Set<() => void>();
let storageListenerBound = false;

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function bindStorageSync(): void {
  if (storageListenerBound || typeof window === "undefined") return;
  storageListenerBound = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    cachedConfig = parseStoredComposerAtmosphereConfig(event.newValue);
    emitChange();
  });
}

export function getComposerAtmosphereConfig(): ComposerAtmosphereConfig {
  bindStorageSync();
  cachedConfig ??= readFromStorage();
  return cachedConfig;
}

export function updateComposerAtmosphereConfig(
  patch: Partial<ComposerAtmosphereConfig>,
): ComposerAtmosphereConfig {
  const current = getComposerAtmosphereConfig();
  const next: ComposerAtmosphereConfig = {
    ...current,
    ...patch,
    weatherMode:
      patch.weatherMode !== undefined
        ? normalizeWeatherMode(patch.weatherMode)
        : current.weatherMode,
    timeOverrideHour:
      patch.timeOverrideHour !== undefined
        ? normalizeTimeOverrideHour(patch.timeOverrideHour)
        : current.timeOverrideHour,
    glowSpeed: patch.glowSpeed !== undefined ? clampSpeed(patch.glowSpeed) : current.glowSpeed,
    glowThickness:
      patch.glowThickness !== undefined
        ? clampThickness(patch.glowThickness)
        : current.glowThickness,
    readingFontStyle:
      patch.readingFontStyle !== undefined
        ? normalizeReadingFontStyle(patch.readingFontStyle)
        : current.readingFontStyle,
    claudeSerifFont:
      patch.claudeSerifFont !== undefined
        ? normalizeClaudeSerifFont(patch.claudeSerifFont)
        : current.claudeSerifFont,
  };
  cachedConfig = next;
  syncReadingFontAttribute(next.readingFontStyle, next.claudeSerifFont);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore restricted storage environments.
    }
  }
  emitChange();
  return next;
}

export function resetComposerAtmosphereConfigForTests(): void {
  cachedConfig = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore restricted storage environments.
    }
  }
  emitChange();
}

export function subscribeComposerAtmosphereConfig(listener: () => void): () => void {
  bindStorageSync();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useComposerAtmosphereConfig(): ComposerAtmosphereConfig {
  return useSyncExternalStore(
    subscribeComposerAtmosphereConfig,
    getComposerAtmosphereConfig,
    () => DEFAULT_COMPOSER_ATMOSPHERE_CONFIG,
  );
}
