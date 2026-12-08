import { useSyncExternalStore } from "react";
import {
  getComposerAtmosphereConfig,
  type AtmosphereScene,
  type ComposerAtmosphereConfig,
  type ResolvedWeatherCity,
  updateComposerAtmosphereConfig,
} from "./composerAtmosphereConfig";

export interface LiveWeatherSnapshot {
  readonly cityName: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly temperatureC: number;
  readonly weatherCode: number;
  readonly windSpeedKmh: number;
  readonly isDay: boolean;
  readonly fetchedAt: number;
}

export interface EffectiveAtmosphereState {
  readonly scene: AtmosphereScene;
  readonly holiday: "winter-fest" | "lunar-new-year" | "mid-autumn" | null;
  readonly weather: LiveWeatherSnapshot | null;
  readonly windSpeedKmh: number;
}

const WEATHER_CACHE_KEY = "weft:composer-weather-cache:v1";
const WEATHER_TTL_MS = 35 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4500;

/** Lunar New Year (Chuxi..Chu5) and Mid-Autumn (Aug 14..16) Gregorian date ranges, 2025-2035. */
const LUNAR_NEW_YEAR_RANGES: Readonly<Record<number, readonly [string, string]>> = {
  2025: ["01-28", "02-02"],
  2026: ["02-16", "02-21"],
  2027: ["02-05", "02-10"],
  2028: ["01-25", "01-30"],
  2029: ["02-12", "02-17"],
  2030: ["02-02", "02-07"],
  2031: ["01-22", "01-27"],
  2032: ["02-10", "02-15"],
  2033: ["01-30", "02-04"],
  2034: ["02-18", "02-23"],
  2035: ["02-07", "02-12"],
};

const MID_AUTUMN_RANGES: Readonly<Record<number, readonly [string, string]>> = {
  2025: ["10-05", "10-07"],
  2026: ["09-24", "09-26"],
  2027: ["09-14", "09-16"],
  2028: ["10-02", "10-04"],
  2029: ["09-21", "09-23"],
  2030: ["09-11", "09-13"],
  2031: ["09-30", "10-02"],
  2032: ["09-18", "09-20"],
  2033: ["09-07", "09-09"],
  2034: ["09-26", "09-28"],
  2035: ["09-15", "09-17"],
};

function monthDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}-${day}`;
}

export function resolveHolidayOverride(date: Date = new Date()): {
  readonly scene: AtmosphereScene;
  readonly holiday: EffectiveAtmosphereState["holiday"];
} | null {
  const year = date.getFullYear();
  const key = monthDayKey(date);

  if (key >= "12-21" && key <= "12-26") {
    return { scene: "snow", holiday: "winter-fest" };
  }

  const lunarRange = LUNAR_NEW_YEAR_RANGES[year];
  if (lunarRange && key >= lunarRange[0] && key <= lunarRange[1]) {
    return { scene: "lunar", holiday: "lunar-new-year" };
  }

  const midAutumnRange = MID_AUTUMN_RANGES[year];
  if (midAutumnRange && key >= midAutumnRange[0] && key <= midAutumnRange[1]) {
    return { scene: "midautumn", holiday: "mid-autumn" };
  }

  return null;
}

export function mapWmoCodeToScene(
  weatherCode: number,
  isDay: boolean,
  windSpeedKmh: number,
  date: Date = new Date(),
): Exclude<AtmosphereScene, "none"> {
  if (
    weatherCode === 71 ||
    weatherCode === 73 ||
    weatherCode === 75 ||
    weatherCode === 77 ||
    weatherCode === 85 ||
    weatherCode === 86
  ) {
    return "snow";
  }
  if (weatherCode === 95 || weatherCode === 96 || weatherCode === 99) {
    return "thunderstorm";
  }
  if (
    (weatherCode >= 51 && weatherCode <= 67) ||
    weatherCode === 80 ||
    weatherCode === 81 ||
    weatherCode === 82
  ) {
    return "rain";
  }
  if (weatherCode === 45 || weatherCode === 48) {
    return "fog";
  }
  if (!isDay) {
    return "night";
  }
  const month = date.getMonth() + 1;
  if (windSpeedKmh >= 10 && (month === 3 || month === 4)) {
    return "sakura";
  }
  if (windSpeedKmh >= 10 && (month === 10 || month === 11)) {
    return "autumn";
  }
  return "sunny";
}

export function resolveEffectiveAtmosphere(
  config: ComposerAtmosphereConfig,
  weather: LiveWeatherSnapshot | null,
  now: Date = new Date(),
): EffectiveAtmosphereState {
  if (config.weatherMode === "off") {
    return { scene: "none", holiday: null, weather, windSpeedKmh: 0 };
  }

  if (config.weatherMode !== "auto" && config.weatherMode !== "holiday-only") {
    return {
      scene: config.weatherMode,
      holiday: null,
      weather,
      windSpeedKmh: weather?.windSpeedKmh ?? 12,
    };
  }

  const holidayHit = config.holidayOverride ? resolveHolidayOverride(now) : null;

  if (config.weatherMode === "holiday-only") {
    return {
      scene: holidayHit?.scene ?? "none",
      holiday: holidayHit?.holiday ?? null,
      weather,
      windSpeedKmh: weather?.windSpeedKmh ?? 10,
    };
  }

  if (holidayHit) {
    return {
      scene: holidayHit.scene,
      holiday: holidayHit.holiday,
      weather,
      windSpeedKmh: weather?.windSpeedKmh ?? 10,
    };
  }

  if (weather) {
    return {
      scene: mapWmoCodeToScene(weather.weatherCode, weather.isDay, weather.windSpeedKmh, now),
      holiday: null,
      weather,
      windSpeedKmh: weather.windSpeedKmh,
    };
  }

  const hour = now.getHours();
  const isDay = hour >= 6 && hour < 19;
  return {
    scene: isDay ? "sunny" : "night",
    holiday: null,
    weather: null,
    windSpeedKmh: 8,
  };
}

function readCachedWeather(): LiveWeatherSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (
      !parsed ||
      typeof parsed.cityName !== "string" ||
      typeof parsed.latitude !== "number" ||
      typeof parsed.longitude !== "number" ||
      typeof parsed.temperatureC !== "number" ||
      typeof parsed.weatherCode !== "number" ||
      typeof parsed.windSpeedKmh !== "number" ||
      typeof parsed.isDay !== "boolean" ||
      typeof parsed.fetchedAt !== "number"
    ) {
      return null;
    }
    return {
      cityName: parsed.cityName,
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      temperatureC: parsed.temperatureC,
      weatherCode: parsed.weatherCode,
      windSpeedKmh: parsed.windSpeedKmh,
      isDay: parsed.isDay,
      fetchedAt: parsed.fetchedAt,
    };
  } catch {
    return null;
  }
}

function writeCachedWeather(snapshot: LiveWeatherSnapshot | null): void {
  if (typeof window === "undefined") return;
  try {
    if (snapshot === null) window.localStorage.removeItem(WEATHER_CACHE_KEY);
    else window.localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore restricted storage environments.
  }
}

let cachedWeather: LiveWeatherSnapshot | null | undefined;
const weatherListeners = new Set<() => void>();
let inflightRefresh: Promise<LiveWeatherSnapshot | null> | null = null;

function emitWeatherChange(): void {
  for (const listener of weatherListeners) {
    listener();
  }
}

export function getLiveWeatherSnapshot(): LiveWeatherSnapshot | null {
  if (cachedWeather === undefined) {
    cachedWeather = readCachedWeather();
  }
  return cachedWeather;
}

export function subscribeLiveWeather(listener: () => void): () => void {
  weatherListeners.add(listener);
  return () => {
    weatherListeners.delete(listener);
  };
}

export function useLiveWeatherSnapshot(): LiveWeatherSnapshot | null {
  return useSyncExternalStore(subscribeLiveWeather, getLiveWeatherSnapshot, () => null);
}

export function setLiveWeatherSnapshotForTests(snapshot: LiveWeatherSnapshot | null): void {
  cachedWeather = snapshot;
  writeCachedWeather(snapshot);
  emitWeatherChange();
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
): Promise<Record<string, unknown> | null> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer =
    controller !== null ? globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const init: RequestInit = {
      method: "GET",
      headers: { Accept: "application/json" },
    };
    if (controller) {
      init.signal = controller.signal;
    }
    const response = await fetchImpl(url, init);
    if (!response.ok) return null;
    const data = (await response.json()) as unknown;
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
  }
}

export async function detectCityByIp(
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ResolvedWeatherCity | null> {
  if (typeof fetchImpl !== "function") return null;

  const geojs = await fetchJsonWithTimeout("https://get.geojs.io/v1/ip/geo.json", fetchImpl);
  if (geojs) {
    const lat = Number(geojs.latitude);
    const lon = Number(geojs.longitude);
    const name =
      typeof geojs.city === "string" && geojs.city.trim() !== ""
        ? geojs.city.trim()
        : typeof geojs.region === "string" && geojs.region.trim() !== ""
          ? geojs.region.trim()
          : null;
    if (name && Number.isFinite(lat) && Number.isFinite(lon)) {
      return { name, latitude: lat, longitude: lon, source: "auto" };
    }
  }

  const ipwho = await fetchJsonWithTimeout("https://ipwho.is/", fetchImpl);
  if (ipwho && ipwho.success !== false) {
    const lat = Number(ipwho.latitude);
    const lon = Number(ipwho.longitude);
    const name =
      typeof ipwho.city === "string" && ipwho.city.trim() !== ""
        ? ipwho.city.trim()
        : typeof ipwho.region === "string" && ipwho.region.trim() !== ""
          ? ipwho.region.trim()
          : null;
    if (name && Number.isFinite(lat) && Number.isFinite(lon)) {
      return { name, latitude: lat, longitude: lon, source: "auto" };
    }
  }

  return null;
}

export async function geocodeWeatherCity(
  query: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ResolvedWeatherCity | null> {
  const trimmed = query.trim();
  if (!trimmed || typeof fetchImpl !== "function") return null;

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=1&language=zh&format=json`;
  const data = await fetchJsonWithTimeout(url, fetchImpl);
  const results = Array.isArray(data?.results) ? data.results : [];
  const first = results[0] as Record<string, unknown> | undefined;
  if (!first) return null;

  const lat = Number(first.latitude);
  const lon = Number(first.longitude);
  const rawName = typeof first.name === "string" ? first.name.trim() : trimmed;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  return {
    name: rawName || trimmed,
    latitude: lat,
    longitude: lon,
    source: "manual",
  };
}

export async function fetchOpenMeteoWeather(
  city: ResolvedWeatherCity,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<LiveWeatherSnapshot | null> {
  if (typeof fetchImpl !== "function") return null;

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${city.latitude.toFixed(4)}` +
    `&longitude=${city.longitude.toFixed(4)}` +
    `&current=temperature_2m,weather_code,is_day,wind_speed_10m&timezone=auto`;
  const data = await fetchJsonWithTimeout(url, fetchImpl);
  const current =
    data?.current && typeof data.current === "object"
      ? (data.current as Record<string, unknown>)
      : null;
  if (!current) return null;

  const temperatureC = Number(current.temperature_2m);
  const weatherCode = Number(current.weather_code);
  const windSpeedKmh = Number(current.wind_speed_10m);
  const isDay = current.is_day === 1 || current.is_day === true;

  if (!Number.isFinite(temperatureC) || !Number.isFinite(weatherCode)) {
    return null;
  }

  return {
    cityName: city.name,
    latitude: city.latitude,
    longitude: city.longitude,
    temperatureC: Math.round(temperatureC),
    weatherCode,
    windSpeedKmh: Number.isFinite(windSpeedKmh) ? Math.round(windSpeedKmh) : 8,
    isDay,
    fetchedAt: Date.now(),
  };
}

function isAutomatedTestRuntime(): boolean {
  if (typeof navigator !== "undefined" && navigator.webdriver) return true;
  if (
    typeof import.meta !== "undefined" &&
    (import.meta as { env?: { MODE?: string } }).env?.MODE === "test"
  ) {
    return true;
  }
  return false;
}

export async function refreshLiveWeather(options?: {
  readonly force?: boolean;
  readonly cityOverride?: ResolvedWeatherCity | null;
  readonly fetchImpl?: typeof fetch;
}): Promise<LiveWeatherSnapshot | null> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  if (!options?.fetchImpl && isAutomatedTestRuntime()) {
    return getLiveWeatherSnapshot();
  }

  const config = getComposerAtmosphereConfig();
  const targetCity = options?.cityOverride !== undefined ? options.cityOverride : config.city;
  const existing = getLiveWeatherSnapshot();

  if (
    !options?.force &&
    existing &&
    targetCity &&
    Math.abs(existing.latitude - targetCity.latitude) < 0.05 &&
    Math.abs(existing.longitude - targetCity.longitude) < 0.05 &&
    Date.now() - existing.fetchedAt < WEATHER_TTL_MS
  ) {
    return existing;
  }

  if (inflightRefresh && !options?.force) {
    return inflightRefresh;
  }

  const run = (async () => {
    let city = targetCity;
    if (!city) {
      city = await detectCityByIp(fetchImpl);
      if (!city) return existing;
      updateComposerAtmosphereConfig({ city });
    }

    const next = await fetchOpenMeteoWeather(city, fetchImpl);
    if (!next) return existing;

    cachedWeather = next;
    writeCachedWeather(next);
    emitWeatherChange();
    return next;
  })();

  inflightRefresh = run;
  try {
    return await run;
  } finally {
    if (inflightRefresh === run) {
      inflightRefresh = null;
    }
  }
}
