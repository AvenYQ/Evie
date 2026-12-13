import { describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_COMPOSER_ATMOSPHERE_CONFIG,
  normalizeTimeOverrideHour,
  normalizeWeatherMode,
  parseStoredComposerAtmosphereConfig,
} from "./composerAtmosphereConfig";
import {
  detectCityByIp,
  fetchOpenMeteoWeather,
  filterPresetWeatherCities,
  geocodeWeatherCity,
  getLiveWeatherSnapshot,
  getLiveWeatherStatus,
  mapWmoCodeToScene,
  refreshLiveWeather,
  resolveEffectiveAtmosphere,
  resolveHolidayOverride,
  searchWeatherCities,
  setLiveWeatherSnapshotForTests,
  type LiveWeatherSnapshot,
} from "./composerWeatherService";

function mockJsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as Response;
}

describe("composerWeatherService", () => {
  it("resolves winter festival, Lunar New Year, and Mid-Autumn holiday overrides", () => {
    expect(resolveHolidayOverride(new Date("2026-12-24T10:00:00"))).toEqual({
      scene: "snow",
      holiday: "winter-fest",
    });
    expect(resolveHolidayOverride(new Date("2026-02-17T10:00:00"))).toEqual({
      scene: "lunar",
      holiday: "lunar-new-year",
    });
    expect(resolveHolidayOverride(new Date("2026-09-25T20:00:00"))).toEqual({
      scene: "midautumn",
      holiday: "mid-autumn",
    });
    expect(resolveHolidayOverride(new Date("2026-06-15T12:00:00"))).toBeNull();
  });

  it("maps WMO weather codes to the 5 canonical window weathers", () => {
    const summerDay = new Date("2026-07-10T14:00:00");

    expect(mapWmoCodeToScene(73, true, 8, summerDay)).toBe("snow");
    expect(mapWmoCodeToScene(95, true, 16, summerDay)).toBe("storm");
    expect(mapWmoCodeToScene(61, true, 10, summerDay)).toBe("rain");
    expect(mapWmoCodeToScene(45, true, 4, summerDay)).toBe("fog");
    // Clear sky unifies sunny day, golden hour, blue hour & clear night via the 24h solar/lunar clock.
    expect(mapWmoCodeToScene(0, false, 6, summerDay)).toBe("clear");
    expect(mapWmoCodeToScene(0, true, 6, summerDay)).toBe("clear");
    expect(mapWmoCodeToScene(2, true, 14, summerDay)).toBe("clear");
  });

  it("migrates legacy saved weatherMode overrides gracefully without hitting invalid state", () => {
    expect(normalizeWeatherMode("sunny")).toBe("clear");
    expect(normalizeWeatherMode("clear-night")).toBe("clear");
    expect(normalizeWeatherMode("night")).toBe("clear");
    expect(normalizeWeatherMode("cloudy")).toBe("fog");
    expect(normalizeWeatherMode("thunderstorm")).toBe("storm");
    expect(normalizeWeatherMode("nonexistent-mode")).toBe("auto");

    const migrated = parseStoredComposerAtmosphereConfig(
      JSON.stringify({ weatherMode: "sunny", timeOverrideHour: 17.8 }),
    );
    expect(migrated.weatherMode).toBe("clear");
    expect(migrated.timeOverrideHour).toBe(17.8);

    const migratedNight = parseStoredComposerAtmosphereConfig(
      JSON.stringify({ weatherMode: "clear-night", timeOverrideHour: 25.5 }),
    );
    expect(migratedNight.weatherMode).toBe("clear");
    expect(migratedNight.timeOverrideHour).toBe(1.5);

    expect(normalizeTimeOverrideHour(null)).toBeNull();
    expect(normalizeTimeOverrideHour(-1)).toBe(23);
  });

  it("respects off, manual override, holiday-only, and auto precedence", () => {
    const rainyWeather: LiveWeatherSnapshot = {
      cityName: "Hangzhou",
      latitude: 30.27,
      longitude: 120.15,
      temperatureC: 14,
      weatherCode: 61,
      windSpeedKmh: 12,
      isDay: true,
      fetchedAt: 1_765_000_000_000,
    };
    const ordinaryDay = new Date("2026-06-10T14:00:00");
    const christmasDay = new Date("2026-12-25T14:00:00");

    expect(
      resolveEffectiveAtmosphere(
        { ...DEFAULT_COMPOSER_ATMOSPHERE_CONFIG, weatherMode: "off" },
        rainyWeather,
        christmasDay,
      ).scene,
    ).toBe("none");

    expect(
      resolveEffectiveAtmosphere(
        { ...DEFAULT_COMPOSER_ATMOSPHERE_CONFIG, weatherMode: "sakura" },
        rainyWeather,
        christmasDay,
      ).scene,
    ).toBe("sakura");

    expect(
      resolveEffectiveAtmosphere(
        { ...DEFAULT_COMPOSER_ATMOSPHERE_CONFIG, weatherMode: "holiday-only" },
        rainyWeather,
        ordinaryDay,
      ).scene,
    ).toBe("none");

    expect(
      resolveEffectiveAtmosphere(
        { ...DEFAULT_COMPOSER_ATMOSPHERE_CONFIG, weatherMode: "auto", holidayOverride: true },
        rainyWeather,
        christmasDay,
      ).scene,
    ).toBe("snow");

    expect(
      resolveEffectiveAtmosphere(
        { ...DEFAULT_COMPOSER_ATMOSPHERE_CONFIG, weatherMode: "auto", holidayOverride: false },
        rainyWeather,
        christmasDay,
      ).scene,
    ).toBe("rain");

    expect(
      resolveEffectiveAtmosphere(
        { ...DEFAULT_COMPOSER_ATMOSPHERE_CONFIG, weatherMode: "auto", holidayOverride: true },
        null,
        new Date("2026-06-10T22:30:00"),
      ).scene,
    ).toBe("clear");
  });

  it("parses IP detection, Open-Meteo geocoding, and current weather snapshots", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("geojs.io")) {
        return mockJsonResponse({ city: "Beijing", latitude: "39.9042", longitude: "116.4074" });
      }
      if (url.includes("geocoding-api.open-meteo.com")) {
        return mockJsonResponse({
          results: [{ name: "哈尔滨", latitude: 45.8038, longitude: 126.5349 }],
        });
      }
      if (url.includes("api.open-meteo.com")) {
        return mockJsonResponse({
          current: { temperature_2m: -4.2, weather_code: 73, is_day: 1, wind_speed_10m: 11.4 },
        });
      }
      return mockJsonResponse({}, false);
    });

    const detected = await detectCityByIp(fetchMock);
    expect(detected).toEqual({
      name: "Beijing",
      latitude: 39.9042,
      longitude: 116.4074,
      source: "auto",
    });

    const geocoded = await geocodeWeatherCity("哈尔滨", fetchMock);
    expect(geocoded).toEqual({
      name: "哈尔滨",
      latitude: 45.8038,
      longitude: 126.5349,
      source: "manual",
    });

    const weather = await fetchOpenMeteoWeather(geocoded!, fetchMock);
    expect(weather).toMatchObject({
      cityName: "哈尔滨",
      temperatureC: -4,
      weatherCode: 73,
      windSpeedKmh: 11,
      isDay: true,
    });
  });

  it("supports free city search with Chinese suffix normalization, built-in presets, and multi-candidate results", async () => {
    // Suffix-normalized preset match works immediately without hitting Open-Meteo (avoids "上海市" -> Illinois, US).
    const offlineFetch = vi.fn<typeof fetch>(async () => mockJsonResponse({}, false));
    const shanghai = await geocodeWeatherCity("上海市", offlineFetch);
    expect(shanghai).toEqual({
      name: "上海",
      latitude: 31.2304,
      longitude: 121.4737,
      source: "manual",
    });
    expect(offlineFetch).not.toHaveBeenCalled();

    // Pinyin / English filtering works immediately on built-in cities.
    expect(filterPresetWeatherCities("hangzhou")[0]?.name).toBe("杭州");
    expect(filterPresetWeatherCities("tokyo")[0]?.name).toBe("东京");

    // Global search returns multiple region-labeled candidates and strips "市" before querying Open-Meteo.
    const requestedUrls: string[] = [];
    const searchFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      return mockJsonResponse({
        results: [
          {
            name: "朝阳",
            admin1: "北京市",
            country: "中国",
            latitude: 39.9219,
            longitude: 116.4436,
          },
          {
            name: "朝阳",
            admin1: "辽宁省",
            country: "中国",
            latitude: 41.5734,
            longitude: 120.4503,
          },
        ],
      });
    });

    const candidates = await searchWeatherCities("朝阳市", searchFetch);
    expect(requestedUrls[0]).toContain("name=%E6%9C%9D%E9%98%B3");
    expect(candidates.map((c) => `${c.name} (${c.region})`)).toEqual([
      "朝阳 (北京市 · 中国)",
      "朝阳 (辽宁省 · 中国)",
    ]);
  });

  it("clears stale weather when switching cities fails, surfaces fetch status, and ignores stale snapshots for another city", async () => {
    const shanghaiCity = {
      name: "上海",
      latitude: 31.2304,
      longitude: 121.4737,
      source: "manual" as const,
    };
    const nanjingCity = {
      name: "南京",
      latitude: 32.0603,
      longitude: 118.7969,
      source: "manual" as const,
    };
    const shanghaiSnow: LiveWeatherSnapshot = {
      cityName: "上海",
      latitude: shanghaiCity.latitude,
      longitude: shanghaiCity.longitude,
      temperatureC: 2,
      weatherCode: 73,
      windSpeedKmh: 10,
      isDay: true,
      fetchedAt: 1_765_000_000_000,
    };

    // Rendering ignores a cached snapshot belonging to a different city.
    const mismatched = resolveEffectiveAtmosphere(
      {
        ...DEFAULT_COMPOSER_ATMOSPHERE_CONFIG,
        weatherMode: "auto",
        holidayOverride: false,
        city: nanjingCity,
      },
      shanghaiSnow,
      new Date("2026-06-10T14:00:00"),
    );
    expect(mismatched.scene).toBe("clear");
    expect(mismatched.weather).toBeNull();

    // Switching from Shanghai to Nanjing when fetch fails clears Shanghai's stale snapshot and records error status.
    setLiveWeatherSnapshotForTests(shanghaiSnow, "ok");
    const failingFetch: typeof fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    const failedSwitch = await refreshLiveWeather({
      force: true,
      cityOverride: nanjingCity,
      fetchImpl: failingFetch,
    });
    expect(failedSwitch).toBeNull();
    expect(getLiveWeatherSnapshot()).toBeNull();
    expect(getLiveWeatherStatus()).toBe("error");

    // Once Nanjing succeeds, snapshot & status update cleanly.
    const rainyNanjingFetch: typeof fetch = async () =>
      mockJsonResponse({
        current: { temperature_2m: 8.3, weather_code: 61, is_day: 1, wind_speed_10m: 9.7 },
      });
    const refreshed = await refreshLiveWeather({
      force: true,
      cityOverride: nanjingCity,
      fetchImpl: rainyNanjingFetch,
    });
    expect(refreshed).toMatchObject({
      cityName: "南京",
      temperatureC: 8,
      weatherCode: 61,
      isDay: true,
    });
    expect(getLiveWeatherStatus()).toBe("ok");

    // A transient failure while refreshing the same city keeps the last same-city snapshot while marking status error.
    const transientFail = await refreshLiveWeather({
      force: true,
      cityOverride: nanjingCity,
      fetchImpl: failingFetch,
    });
    expect(transientFail?.cityName).toBe("南京");
    expect(getLiveWeatherStatus()).toBe("error");

    // Clean up module state for subsequent tests.
    setLiveWeatherSnapshotForTests(null, "idle");
  });

  it("drops an older in-flight city refresh when a newer city switch completes first", async () => {
    const shanghaiCity = {
      name: "上海",
      latitude: 31.2304,
      longitude: 121.4737,
      source: "manual" as const,
    };
    const nanjingCity = {
      name: "南京",
      latitude: 32.0603,
      longitude: 118.7969,
      source: "manual" as const,
    };
    setLiveWeatherSnapshotForTests(null, "idle");

    let resolveShanghai!: (response: Response) => void;
    const slowShanghaiFetch: typeof fetch = () =>
      new Promise<Response>((resolve) => {
        resolveShanghai = resolve;
      });
    const fastNanjingFetch: typeof fetch = async () =>
      mockJsonResponse({
        current: { temperature_2m: 9, weather_code: 61, is_day: 1, wind_speed_10m: 12 },
      });

    const shanghaiPromise = refreshLiveWeather({
      force: true,
      cityOverride: shanghaiCity,
      fetchImpl: slowShanghaiFetch,
    });
    const nanjingResult = await refreshLiveWeather({
      force: true,
      cityOverride: nanjingCity,
      fetchImpl: fastNanjingFetch,
    });
    expect(nanjingResult?.cityName).toBe("南京");

    resolveShanghai(
      mockJsonResponse({
        current: { temperature_2m: 25, weather_code: 0, is_day: 1, wind_speed_10m: 5 },
      }),
    );
    await shanghaiPromise;

    expect(getLiveWeatherSnapshot()?.cityName).toBe("南京");
    expect(getLiveWeatherStatus()).toBe("ok");
    setLiveWeatherSnapshotForTests(null, "idle");
  });
});
