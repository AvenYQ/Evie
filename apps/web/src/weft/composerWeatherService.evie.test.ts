import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_COMPOSER_ATMOSPHERE_CONFIG } from "./composerAtmosphereConfig";
import {
  detectCityByIp,
  fetchOpenMeteoWeather,
  geocodeWeatherCity,
  mapWmoCodeToScene,
  resolveEffectiveAtmosphere,
  resolveHolidayOverride,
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

  it("maps WMO weather codes and seasonal breezes to composer scenes", () => {
    const summerDay = new Date("2026-07-10T14:00:00");
    const springDay = new Date("2026-04-03T14:00:00");
    const autumnDay = new Date("2026-10-20T14:00:00");

    expect(mapWmoCodeToScene(73, true, 8, summerDay)).toBe("snow");
    expect(mapWmoCodeToScene(95, true, 16, summerDay)).toBe("thunderstorm");
    expect(mapWmoCodeToScene(61, true, 10, summerDay)).toBe("rain");
    expect(mapWmoCodeToScene(45, true, 4, summerDay)).toBe("fog");
    expect(mapWmoCodeToScene(0, false, 6, summerDay)).toBe("night");
    expect(mapWmoCodeToScene(1, true, 14, springDay)).toBe("sakura");
    expect(mapWmoCodeToScene(1, true, 14, autumnDay)).toBe("autumn");
    expect(mapWmoCodeToScene(0, true, 6, summerDay)).toBe("sunny");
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
    ).toBe("night");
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
});
