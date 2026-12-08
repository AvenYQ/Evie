import { useSyncExternalStore } from "react";

export type AtmosphereScene =
  | "none"
  | "snow"
  | "rain"
  | "thunderstorm"
  | "sunny"
  | "night"
  | "fog"
  | "sakura"
  | "autumn"
  | "lunar"
  | "midautumn";

export type ComposerWeatherMode =
  | "auto"
  | "holiday-only"
  | "off"
  | Exclude<AtmosphereScene, "none">;

export type ComposerGlowPalette = "gemini" | "aurora" | "prism" | "neon" | "theme";

export type SidebarRadarStyle = "hairline" | "mist" | "left-bar";

export type SidebarRadarTint = "monochrome" | "follow";

export interface ResolvedWeatherCity {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly source: "auto" | "manual";
}

export interface ComposerAtmosphereConfig {
  readonly weatherMode: ComposerWeatherMode;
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
}

export const MIN_COMPOSER_GLOW_SPEED = 0.15;
export const MAX_COMPOSER_GLOW_SPEED = 1.5;
export const MIN_COMPOSER_GLOW_THICKNESS = 15;
export const MAX_COMPOSER_GLOW_THICKNESS = 100;

export const DEFAULT_COMPOSER_ATMOSPHERE_CONFIG: ComposerAtmosphereConfig = {
  weatherMode: "auto",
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
};

const STORAGE_KEY = "weft:composer-atmosphere:v1";

const VALID_WEATHER_MODES: ReadonlySet<string> = new Set<ComposerWeatherMode>([
  "auto",
  "holiday-only",
  "off",
  "snow",
  "rain",
  "thunderstorm",
  "sunny",
  "night",
  "fog",
  "sakura",
  "autumn",
  "lunar",
  "midautumn",
]);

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

function parseStoredConfig(raw: string | null): ComposerAtmosphereConfig {
  if (!raw) return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
    return {
      weatherMode:
        typeof parsed.weatherMode === "string" && VALID_WEATHER_MODES.has(parsed.weatherMode)
          ? (parsed.weatherMode as ComposerWeatherMode)
          : DEFAULT_COMPOSER_ATMOSPHERE_CONFIG.weatherMode,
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
    };
  } catch {
    return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
  }
}

function readFromStorage(): ComposerAtmosphereConfig {
  if (typeof window === "undefined") return DEFAULT_COMPOSER_ATMOSPHERE_CONFIG;
  try {
    return parseStoredConfig(window.localStorage.getItem(STORAGE_KEY));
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
    cachedConfig = parseStoredConfig(event.newValue);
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
    glowSpeed: patch.glowSpeed !== undefined ? clampSpeed(patch.glowSpeed) : current.glowSpeed,
    glowThickness:
      patch.glowThickness !== undefined
        ? clampThickness(patch.glowThickness)
        : current.glowThickness,
  };
  cachedConfig = next;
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
