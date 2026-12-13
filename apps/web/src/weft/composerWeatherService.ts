import { useSyncExternalStore } from "react";
import {
  getComposerAtmosphereConfig,
  normalizeWeatherMode,
  type AtmosphereScene,
  type ComposerAtmosphereConfig,
  type ResolvedWeatherCity,
  type WindowWeather,
  updateComposerAtmosphereConfig,
} from "./composerAtmosphereConfig";

export type LiveWeatherFetchStatus = "idle" | "loading" | "ok" | "error";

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

export interface WeatherCityCandidate {
  readonly id: string;
  readonly name: string;
  readonly region: string;
  readonly latitude: number;
  readonly longitude: number;
}

interface PresetWeatherCityEntry extends WeatherCityCandidate {
  readonly aliases: ReadonlyArray<string>;
}

const PRESET_WEATHER_CITY_ENTRIES: ReadonlyArray<PresetWeatherCityEntry> = [
  {
    id: "cn-shanghai",
    name: "上海",
    region: "中国",
    latitude: 31.2304,
    longitude: 121.4737,
    aliases: ["shanghai", "sh", "上海市", "魔都"],
  },
  {
    id: "cn-beijing",
    name: "北京",
    region: "中国",
    latitude: 39.9042,
    longitude: 116.4074,
    aliases: ["beijing", "bj", "北京市"],
  },
  {
    id: "cn-hangzhou",
    name: "杭州",
    region: "浙江 · 中国",
    latitude: 30.2741,
    longitude: 120.1551,
    aliases: ["hangzhou", "hz", "杭州市"],
  },
  {
    id: "cn-shenzhen",
    name: "深圳",
    region: "广东 · 中国",
    latitude: 22.5431,
    longitude: 114.0579,
    aliases: ["shenzhen", "sz", "深圳市"],
  },
  {
    id: "cn-guangzhou",
    name: "广州",
    region: "广东 · 中国",
    latitude: 23.1291,
    longitude: 113.2644,
    aliases: ["guangzhou", "gz", "广州市"],
  },
  {
    id: "cn-suzhou",
    name: "苏州",
    region: "江苏 · 中国",
    latitude: 31.299,
    longitude: 120.5853,
    aliases: ["suzhou", "苏州市"],
  },
  {
    id: "cn-chengdu",
    name: "成都",
    region: "四川 · 中国",
    latitude: 30.5728,
    longitude: 104.0668,
    aliases: ["chengdu", "cd", "成都市"],
  },
  {
    id: "cn-nanjing",
    name: "南京",
    region: "江苏 · 中国",
    latitude: 32.0603,
    longitude: 118.7969,
    aliases: ["nanjing", "nj", "南京市"],
  },
  {
    id: "cn-wuhan",
    name: "武汉",
    region: "湖北 · 中国",
    latitude: 30.5928,
    longitude: 114.3055,
    aliases: ["wuhan", "wh", "武汉市"],
  },
  {
    id: "cn-chongqing",
    name: "重庆",
    region: "中国",
    latitude: 29.563,
    longitude: 106.5516,
    aliases: ["chongqing", "cq", "重庆市"],
  },
  {
    id: "cn-xian",
    name: "西安",
    region: "陕西 · 中国",
    latitude: 34.3416,
    longitude: 108.9398,
    aliases: ["xian", "xi'an", "西安市"],
  },
  {
    id: "cn-ningbo",
    name: "宁波",
    region: "浙江 · 中国",
    latitude: 29.8683,
    longitude: 121.544,
    aliases: ["ningbo", "nb", "宁波市"],
  },
  {
    id: "cn-jiaxing",
    name: "嘉兴",
    region: "浙江 · 中国",
    latitude: 30.7468,
    longitude: 120.7555,
    aliases: ["jiaxing", "jx", "嘉兴市"],
  },
  {
    id: "cn-wuxi",
    name: "无锡",
    region: "江苏 · 中国",
    latitude: 31.4912,
    longitude: 120.3119,
    aliases: ["wuxi", "无锡市"],
  },
  {
    id: "cn-tianjin",
    name: "天津",
    region: "中国",
    latitude: 39.0842,
    longitude: 117.201,
    aliases: ["tianjin", "tj", "天津市"],
  },
  {
    id: "cn-changsha",
    name: "长沙",
    region: "湖南 · 中国",
    latitude: 28.2282,
    longitude: 112.9388,
    aliases: ["changsha", "cs", "长沙市"],
  },
  {
    id: "cn-xiamen",
    name: "厦门",
    region: "福建 · 中国",
    latitude: 24.4798,
    longitude: 118.0894,
    aliases: ["xiamen", "xm", "厦门市"],
  },
  {
    id: "cn-qingdao",
    name: "青岛",
    region: "山东 · 中国",
    latitude: 36.0671,
    longitude: 120.3826,
    aliases: ["qingdao", "qd", "青岛市"],
  },
  {
    id: "cn-hefei",
    name: "合肥",
    region: "安徽 · 中国",
    latitude: 31.8206,
    longitude: 117.2272,
    aliases: ["hefei", "hf", "合肥市"],
  },
  {
    id: "cn-zhengzhou",
    name: "郑州",
    region: "河南 · 中国",
    latitude: 34.7466,
    longitude: 113.6253,
    aliases: ["zhengzhou", "zz", "郑州市"],
  },
  {
    id: "cn-fuzhou",
    name: "福州",
    region: "福建 · 中国",
    latitude: 26.0745,
    longitude: 119.2965,
    aliases: ["fuzhou", "fz", "福州市"],
  },
  {
    id: "cn-wenzhou",
    name: "温州",
    region: "浙江 · 中国",
    latitude: 27.9938,
    longitude: 120.6994,
    aliases: ["wenzhou", "wz", "温州市"],
  },
  {
    id: "cn-dalian",
    name: "大连",
    region: "辽宁 · 中国",
    latitude: 38.914,
    longitude: 121.6147,
    aliases: ["dalian", "dl", "大连市"],
  },
  {
    id: "cn-shenyang",
    name: "沈阳",
    region: "辽宁 · 中国",
    latitude: 41.8057,
    longitude: 123.4315,
    aliases: ["shenyang", "sy", "沈阳市"],
  },
  {
    id: "cn-harbin",
    name: "哈尔滨",
    region: "黑龙江 · 中国",
    latitude: 45.8038,
    longitude: 126.5349,
    aliases: ["harbin", "haerbin", "哈尔滨市"],
  },
  {
    id: "cn-kunming",
    name: "昆明",
    region: "云南 · 中国",
    latitude: 25.0389,
    longitude: 102.7183,
    aliases: ["kunming", "km", "昆明市"],
  },
  {
    id: "cn-jinan",
    name: "济南",
    region: "山东 · 中国",
    latitude: 36.6512,
    longitude: 117.1201,
    aliases: ["jinan", "jn", "济南市"],
  },
  {
    id: "cn-changzhou",
    name: "常州",
    region: "江苏 · 中国",
    latitude: 31.8112,
    longitude: 119.9741,
    aliases: ["changzhou", "常州市"],
  },
  {
    id: "cn-nantong",
    name: "南通",
    region: "江苏 · 中国",
    latitude: 31.9802,
    longitude: 120.8943,
    aliases: ["nantong", "南通市"],
  },
  {
    id: "cn-hongkong",
    name: "香港",
    region: "中国香港",
    latitude: 22.3193,
    longitude: 114.1694,
    aliases: ["hong kong", "hongkong", "hk", "香港特别行政区"],
  },
  {
    id: "cn-taipei",
    name: "台北",
    region: "中国台湾",
    latitude: 25.033,
    longitude: 121.5654,
    aliases: ["taipei", "台北市", "臺北"],
  },
  {
    id: "jp-tokyo",
    name: "东京",
    region: "日本",
    latitude: 35.6762,
    longitude: 139.6503,
    aliases: ["tokyo", "jp", "東京都"],
  },
  {
    id: "kr-seoul",
    name: "首尔",
    region: "韩国",
    latitude: 37.5665,
    longitude: 126.978,
    aliases: ["seoul", "kr"],
  },
  {
    id: "sg-singapore",
    name: "新加坡",
    region: "新加坡",
    latitude: 1.3521,
    longitude: 103.8198,
    aliases: ["singapore", "sg"],
  },
  {
    id: "uk-london",
    name: "伦敦",
    region: "英国",
    latitude: 51.5072,
    longitude: -0.1276,
    aliases: ["london", "uk"],
  },
  {
    id: "us-sf",
    name: "旧金山",
    region: "美国",
    latitude: 37.7749,
    longitude: -122.4194,
    aliases: ["san francisco", "sf", "bay area"],
  },
  {
    id: "us-ny",
    name: "纽约",
    region: "美国",
    latitude: 40.7128,
    longitude: -74.006,
    aliases: ["new york", "nyc", "ny"],
  },
  {
    id: "us-seattle",
    name: "西雅图",
    region: "美国",
    latitude: 47.6062,
    longitude: -122.3321,
    aliases: ["seattle", "sea"],
  },
  {
    id: "au-sydney",
    name: "悉尼",
    region: "澳大利亚",
    latitude: -33.8688,
    longitude: 151.2093,
    aliases: ["sydney", "au"],
  },
];

export const PRESET_WEATHER_CITIES: ReadonlyArray<WeatherCityCandidate> =
  PRESET_WEATHER_CITY_ENTRIES.map(({ id, name, region, latitude, longitude }) => ({
    id,
    name,
    region,
    latitude,
    longitude,
  }));

function normalizeCityQuery(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // Strip Chinese administrative suffixes ("上海市" -> "上海", "杭州市" -> "杭州") so Open-Meteo
  // matches the Chinese city instead of unrelated overseas homonyms (e.g. "上海市" -> Illinois, US).
  if (/[\u3400-\u9fff]/u.test(trimmed)) {
    const stripped = trimmed
      .replace(/(?:特别行政区|自治区|自治州|地区|盟)$/u, "")
      .replace(/市$/u, "");
    if (stripped.length >= 2) return stripped;
  }
  return trimmed;
}

export function filterPresetWeatherCities(query: string): ReadonlyArray<WeatherCityCandidate> {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return PRESET_WEATHER_CITIES;
  const normalized = normalizeCityQuery(query).toLowerCase();
  return PRESET_WEATHER_CITY_ENTRIES.filter((entry) => {
    const name = entry.name.toLowerCase();
    const region = entry.region.toLowerCase();
    if (name.includes(trimmed) || name.includes(normalized) || region.includes(trimmed)) {
      return true;
    }
    return entry.aliases.some(
      (alias) => alias.includes(trimmed) || (normalized.length >= 2 && alias.includes(normalized)),
    );
  }).map(({ id, name, region, latitude, longitude }) => ({
    id,
    name,
    region,
    latitude,
    longitude,
  }));
}

function findExactPresetCity(query: string): WeatherCityCandidate | null {
  const trimmed = query.trim().toLowerCase();
  const normalized = normalizeCityQuery(query).toLowerCase();
  if (!trimmed) return null;
  const matched = PRESET_WEATHER_CITY_ENTRIES.find(
    (entry) =>
      entry.name.toLowerCase() === trimmed ||
      entry.name.toLowerCase() === normalized ||
      entry.aliases.some((alias) => alias === trimmed || alias === normalized),
  );
  if (!matched) return null;
  return {
    id: matched.id,
    name: matched.name,
    region: matched.region,
    latitude: matched.latitude,
    longitude: matched.longitude,
  };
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
  _isDay = true,
  _windSpeedKmh = 0,
  _date: Date = new Date(),
): WindowWeather {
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
    return "storm";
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
  return "clear";
}

export function isMatchingWeatherCity(
  snapshot: Pick<LiveWeatherSnapshot, "latitude" | "longitude">,
  city: Pick<ResolvedWeatherCity, "latitude" | "longitude">,
): boolean {
  return (
    Math.abs(snapshot.latitude - city.latitude) < 0.05 &&
    Math.abs(snapshot.longitude - city.longitude) < 0.05
  );
}

export function resolveEffectiveAtmosphere(
  config: ComposerAtmosphereConfig,
  weather: LiveWeatherSnapshot | null,
  now: Date = new Date(),
): EffectiveAtmosphereState {
  const mode = normalizeWeatherMode(config.weatherMode);
  const matchingWeather =
    weather && (!config.city || isMatchingWeatherCity(weather, config.city)) ? weather : null;

  if (mode === "off") {
    return { scene: "none", holiday: null, weather: matchingWeather, windSpeedKmh: 0 };
  }

  if (mode !== "auto" && mode !== "holiday-only") {
    return {
      scene: mode,
      holiday: null,
      weather: matchingWeather,
      windSpeedKmh: matchingWeather?.windSpeedKmh ?? 12,
    };
  }

  const holidayHit = config.holidayOverride ? resolveHolidayOverride(now) : null;

  if (mode === "holiday-only") {
    return {
      scene: holidayHit?.scene ?? "none",
      holiday: holidayHit?.holiday ?? null,
      weather: matchingWeather,
      windSpeedKmh: matchingWeather?.windSpeedKmh ?? 10,
    };
  }

  if (holidayHit) {
    return {
      scene: holidayHit.scene,
      holiday: holidayHit.holiday,
      weather: matchingWeather,
      windSpeedKmh: matchingWeather?.windSpeedKmh ?? 10,
    };
  }

  if (matchingWeather) {
    return {
      scene: mapWmoCodeToScene(
        matchingWeather.weatherCode,
        matchingWeather.isDay,
        matchingWeather.windSpeedKmh,
        now,
      ),
      holiday: null,
      weather: matchingWeather,
      windSpeedKmh: matchingWeather.windSpeedKmh,
    };
  }

  return {
    scene: "clear",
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
let weatherFetchStatus: LiveWeatherFetchStatus = "idle";
let refreshGeneration = 0;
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

export function getLiveWeatherStatus(): LiveWeatherFetchStatus {
  return weatherFetchStatus;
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

export function useLiveWeatherStatus(): LiveWeatherFetchStatus {
  return useSyncExternalStore(subscribeLiveWeather, getLiveWeatherStatus, () => "idle");
}

export function setLiveWeatherSnapshotForTests(
  snapshot: LiveWeatherSnapshot | null,
  status: LiveWeatherFetchStatus = snapshot ? "ok" : "idle",
): void {
  refreshGeneration += 1;
  cachedWeather = snapshot;
  weatherFetchStatus = status;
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

function formatOpenMeteoRegion(entry: Record<string, unknown>, name: string): string {
  const parts: string[] = [];
  const admin1 = typeof entry.admin1 === "string" ? entry.admin1.trim() : "";
  const country = typeof entry.country === "string" ? entry.country.trim() : "";
  if (admin1 && admin1 !== name && admin1 !== `${name}市`) {
    parts.push(admin1);
  }
  if (country && !parts.includes(country)) {
    parts.push(country);
  }
  return parts.join(" · ");
}

export async function searchWeatherCities(
  query: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ReadonlyArray<WeatherCityCandidate>> {
  const trimmed = query.trim();
  if (!trimmed) return PRESET_WEATHER_CITIES;

  const presetMatches = filterPresetWeatherCities(trimmed);
  if (typeof fetchImpl !== "function") {
    return presetMatches;
  }

  const normalized = normalizeCityQuery(trimmed);
  const fetchCandidates = async (term: string): Promise<ReadonlyArray<WeatherCityCandidate>> => {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(term)}&count=8&language=zh&format=json`;
    const data = await fetchJsonWithTimeout(url, fetchImpl);
    const results = Array.isArray(data?.results) ? data.results : [];
    const parsed: WeatherCityCandidate[] = [];
    for (const raw of results) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Record<string, unknown>;
      const lat = Number(entry.latitude);
      const lon = Number(entry.longitude);
      const name = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const region = formatOpenMeteoRegion(entry, name);
      parsed.push({
        id: `om:${lat.toFixed(3)},${lon.toFixed(3)}:${name}`,
        name,
        region,
        latitude: lat,
        longitude: lon,
      });
    }
    return parsed;
  };

  let remote = await fetchCandidates(normalized);
  if (remote.length === 0 && normalized !== trimmed) {
    remote = await fetchCandidates(trimmed);
  }

  // Merge preset matches first (fast & clean labels), then append non-overlapping global results.
  const merged: WeatherCityCandidate[] = [...presetMatches];
  for (const candidate of remote) {
    const duplicatesExisting = merged.some(
      (existing) =>
        Math.abs(existing.latitude - candidate.latitude) < 0.15 &&
        Math.abs(existing.longitude - candidate.longitude) < 0.15,
    );
    if (!duplicatesExisting) {
      merged.push(candidate);
    }
  }
  return merged.slice(0, 12);
}

export async function geocodeWeatherCity(
  query: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ResolvedWeatherCity | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const exactPreset = findExactPresetCity(trimmed);
  if (exactPreset) {
    return {
      name: exactPreset.name,
      latitude: exactPreset.latitude,
      longitude: exactPreset.longitude,
      source: "manual",
    };
  }

  const results = await searchWeatherCities(trimmed, fetchImpl);
  const first = results[0];
  if (!first) return null;

  return {
    name: first.name,
    latitude: first.latitude,
    longitude: first.longitude,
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
    isMatchingWeatherCity(existing, targetCity) &&
    Date.now() - existing.fetchedAt < WEATHER_TTL_MS
  ) {
    if (weatherFetchStatus !== "ok") {
      weatherFetchStatus = "ok";
      emitWeatherChange();
    }
    return existing;
  }

  if (inflightRefresh && !options?.force) {
    return inflightRefresh;
  }

  const gen = ++refreshGeneration;
  // Clear a previous city's snapshot immediately when switching cities so stale weather never leaks.
  if (existing && targetCity && !isMatchingWeatherCity(existing, targetCity)) {
    cachedWeather = null;
    writeCachedWeather(null);
  }
  weatherFetchStatus = "loading";
  emitWeatherChange();

  const run = (async () => {
    let city = targetCity;
    if (!city) {
      city = await detectCityByIp(fetchImpl);
      if (gen !== refreshGeneration) return getLiveWeatherSnapshot();
      if (!city) {
        weatherFetchStatus = "error";
        emitWeatherChange();
        return getLiveWeatherSnapshot();
      }
      updateComposerAtmosphereConfig({ city });
    }

    const next = await fetchOpenMeteoWeather(city, fetchImpl);
    if (gen !== refreshGeneration) return getLiveWeatherSnapshot();
    if (!next) {
      const current = getLiveWeatherSnapshot();
      if (current && !isMatchingWeatherCity(current, city)) {
        cachedWeather = null;
        writeCachedWeather(null);
      }
      weatherFetchStatus = "error";
      emitWeatherChange();
      return getLiveWeatherSnapshot();
    }

    cachedWeather = next;
    weatherFetchStatus = "ok";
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
