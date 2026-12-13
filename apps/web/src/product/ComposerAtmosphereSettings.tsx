import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  LocateFixedIcon,
  MapPinIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
} from "lucide-react";

import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Spinner } from "../components/ui/spinner";
import { Switch } from "../components/ui/switch";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { cn } from "../lib/utils";
import {
  formatClockHour,
  getLocalClockHour,
  SOLAR_TIME_PRESETS,
  type SolarTimePreset,
} from "../weft/solarSky";
import {
  MAX_COMPOSER_GLOW_SPEED,
  MAX_COMPOSER_GLOW_THICKNESS,
  MIN_COMPOSER_GLOW_SPEED,
  MIN_COMPOSER_GLOW_THICKNESS,
  type ComposerGlowPalette,
  type ComposerWeatherMode,
  type ResolvedWeatherCity,
  type SidebarRadarStyle,
  type SidebarRadarTint,
  updateComposerAtmosphereConfig,
  useComposerAtmosphereConfig,
} from "../weft/composerAtmosphereConfig";
import { ComposerAtmospherePreview } from "../weft/ComposerAtmospherePreview";
import {
  detectCityByIp,
  filterPresetWeatherCities,
  isMatchingWeatherCity,
  PRESET_WEATHER_CITIES,
  refreshLiveWeather,
  searchWeatherCities,
  useLiveWeatherSnapshot,
  useLiveWeatherStatus,
  type WeatherCityCandidate,
} from "../weft/composerWeatherService";

const WEATHER_MODE_OPTIONS: ReadonlyArray<readonly [ComposerWeatherMode, string | Msg]> = [
  ["auto", msg("Auto (city weather)")],
  ["clear", msg("Clear sky (24h solar & lunar)")],
  ["fog", msg("Fog & mist")],
  ["rain", msg("Light rain")],
  ["storm", msg("Thunderstorm")],
  ["snow", msg("Snow & frost")],
  ["holiday-only", msg("Holidays only")],
  ["lunar", msg("Lunar New Year filigree")],
  ["midautumn", msg("Mid-Autumn moonlight")],
  ["off", msg("Off")],
];

const TIME_PRESET_LABELS: Readonly<Record<SolarTimePreset["id"], string | Msg>> = {
  dawn: msg("Dawn"),
  noon: msg("Noon"),
  afternoon: msg("Afternoon"),
  sunset: msg("Sunset"),
  "blue-hour": msg("Blue hour"),
  night: msg("Night"),
};

const GLOW_PALETTE_OPTIONS: ReadonlyArray<{
  readonly id: ComposerGlowPalette;
  readonly label: string | Msg;
  readonly swatch: string;
}> = [
  {
    id: "gemini",
    label: msg("Gemini"),
    swatch:
      "conic-gradient(from 20deg, #6366f1, #e14b80, #f96c3e, #f5b42a, #7dd3a0, #38bdf8, #6366f1)",
  },
  {
    id: "aurora",
    label: msg("Aurora"),
    swatch: "conic-gradient(from 20deg, #22d3ee, #34d399, #60a5fa, #a78bfa, #22d3ee)",
  },
  {
    id: "prism",
    label: msg("Prism"),
    swatch:
      "conic-gradient(from 20deg, #38bdf8, #818cf8, #f472b6, #fb923c, #facc15, #4ade80, #38bdf8)",
  },
  {
    id: "neon",
    label: msg("Neon"),
    swatch: "conic-gradient(from 20deg, #06b6d4, #ec4899, #a855f7, #3b82f6, #06b6d4)",
  },
  {
    id: "theme",
    label: msg("Theme color"),
    swatch:
      "radial-gradient(circle at 35% 35%, #ffffff 0%, var(--app-theme-accent, var(--primary)) 65%)",
  },
];

const SIDEBAR_RADAR_STYLE_OPTIONS: ReadonlyArray<readonly [SidebarRadarStyle, string | Msg]> = [
  ["hairline", msg("Glide hairline")],
  ["mist", msg("Whisper mist")],
  ["left-bar", msg("Left filament")],
];

const SIDEBAR_RADAR_TINT_OPTIONS: ReadonlyArray<readonly [SidebarRadarTint, string | Msg]> = [
  ["monochrome", msg("Monochrome")],
  ["follow", msg("Soft palette tint")],
];

export function ComposerAtmosphereSettings() {
  const gt = useGT();
  const m = useMessages();
  const config = useComposerAtmosphereConfig();
  const weather = useLiveWeatherSnapshot();
  const weatherStatus = useLiveWeatherStatus();

  const [cityPickerOpen, setCityPickerOpen] = useState(false);
  const [citySearch, setCitySearch] = useState("");
  const [remoteSearch, setRemoteSearch] = useState<{
    readonly query: string;
    readonly results: ReadonlyArray<WeatherCityCandidate>;
  } | null>(null);
  const [remoteDoneQuery, setRemoteDoneQuery] = useState<string | null>(null);
  const [cityStatus, setCityStatus] = useState<"idle" | "busy" | "not-found">("idle");
  const searchGenRef = useRef(0);

  const trimmedCitySearch = citySearch.trim();
  const immediateCities = filterPresetWeatherCities(trimmedCitySearch);
  const searchResults =
    trimmedCitySearch.length > 0 && remoteSearch?.query === trimmedCitySearch
      ? remoteSearch.results
      : immediateCities;
  const searchingCities =
    cityPickerOpen && trimmedCitySearch.length > 0 && remoteDoneQuery !== trimmedCitySearch;

  const activeModeEntry = WEATHER_MODE_OPTIONS.find(([value]) => value === config.weatherMode);
  const activeModeLabel = activeModeEntry ? m(activeModeEntry[1]) : m(WEATHER_MODE_OPTIONS[0]![1]);

  const effectivePreviewHour =
    config.timeOverrideHour !== null ? config.timeOverrideHour : getLocalClockHour();
  const timeRatio = Math.max(0, Math.min(1, effectivePreviewHour / 23.75));
  const timeSliderStyle = {
    "--settings-slider-progress": `${timeRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - timeRatio}rem`,
  } as CSSProperties;

  const speedRatio =
    (config.glowSpeed - MIN_COMPOSER_GLOW_SPEED) /
    (MAX_COMPOSER_GLOW_SPEED - MIN_COMPOSER_GLOW_SPEED);
  const speedSliderStyle = {
    "--settings-slider-progress": `${speedRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - speedRatio}rem`,
  } as CSSProperties;

  const thicknessRatio =
    (config.glowThickness - MIN_COMPOSER_GLOW_THICKNESS) /
    (MAX_COMPOSER_GLOW_THICKNESS - MIN_COMPOSER_GLOW_THICKNESS);
  const thicknessSliderStyle = {
    "--settings-slider-progress": `${thicknessRatio * 100}%`,
    "--settings-slider-fill-offset": `${0.5 - thicknessRatio}rem`,
  } as CSSProperties;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces external Open-Meteo geocoding lookup while built-in cities filter synchronously during render
  useEffect(() => {
    if (!cityPickerOpen || !trimmedCitySearch) return;
    const gen = ++searchGenRef.current;
    const timer = window.setTimeout(() => {
      void searchWeatherCities(trimmedCitySearch)
        .then((results) => {
          if (searchGenRef.current !== gen) return;
          setRemoteSearch({ query: trimmedCitySearch, results });
        })
        .finally(() => {
          if (searchGenRef.current === gen) {
            setRemoteDoneQuery(trimmedCitySearch);
          }
        });
    }, 240);
    return () => {
      window.clearTimeout(timer);
    };
  }, [cityPickerOpen, trimmedCitySearch]);

  const applySelectedCity = async (candidate: WeatherCityCandidate) => {
    const resolved: ResolvedWeatherCity = {
      name: candidate.name,
      latitude: candidate.latitude,
      longitude: candidate.longitude,
      source: "manual",
    };
    setCityPickerOpen(false);
    setCitySearch("");
    setCityStatus("busy");
    updateComposerAtmosphereConfig({ city: resolved });
    await refreshLiveWeather({ force: true, cityOverride: resolved });
    setCityStatus("idle");
  };

  const handleAutoDetectCity = async () => {
    setCityStatus("busy");
    const detected = await detectCityByIp();
    if (!detected) {
      setCityStatus("not-found");
      return;
    }
    updateComposerAtmosphereConfig({ city: detected });
    await refreshLiveWeather({ force: true, cityOverride: detected });
    setCityStatus("idle");
  };

  const handleRefreshWeather = async () => {
    setCityStatus("busy");
    await refreshLiveWeather({ force: true, cityOverride: config.city });
    setCityStatus("idle");
  };

  const matchingWeather =
    weather && (!config.city || isMatchingWeatherCity(weather, config.city)) ? weather : null;

  const weatherSummary = matchingWeather
    ? weatherStatus === "error"
      ? gt`Current: ${{ city: matchingWeather.cityName }} · ${{ temp: `${matchingWeather.temperatureC}°C` }} (refresh failed)`
      : gt`Current: ${{ city: matchingWeather.cityName }} · ${{ temp: `${matchingWeather.temperatureC}°C` }}`
    : config.city
      ? weatherStatus === "loading"
        ? gt`Fetching live weather for ${{ city: config.city.name }}…`
        : weatherStatus === "error"
          ? gt`Could not fetch live weather for ${{ city: config.city.name }} (falling back to clear sky).`
          : gt`Selected city: ${{ city: config.city.name }}`
      : gt`Choose any city manually or auto-detect without system location prompts.`;

  const quickCities = PRESET_WEATHER_CITIES.slice(0, 12);
  const currentCityLabel = config.city?.name ?? matchingWeather?.cityName ?? null;

  return (
    <SettingsSection title={gt`Composer atmosphere & glow`}>
      {config.glowEnabled || config.sidebarRadarEnabled ? (
        <ComposerAtmospherePreview config={config} />
      ) : null}

      <SettingsRow
        devicePreference
        title={gt`Window-sill weather`}
        description={gt`Turn the composer into a south-facing indoor window synced to local weather and 24-hour sunlight, or preview any scene manually.`}
        control={
          <div className="w-full sm:w-52">
            <Select
              value={config.weatherMode}
              onValueChange={(value) => {
                const match = WEATHER_MODE_OPTIONS.find(([optionValue]) => optionValue === value);
                if (match) updateComposerAtmosphereConfig({ weatherMode: match[0] });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full min-w-0"
                aria-label={gt`Window-sill weather`}
              >
                <SelectValue>{activeModeLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {WEATHER_MODE_OPTIONS.map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {m(label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        }
      />

      {config.weatherMode !== "off" ? (
        <SettingsRow
          devicePreference
          title={gt`Window sunlight time`}
          description={gt`Follow your local clock automatically, or preview any time of day from dawn to midnight.`}
          control={
            <div className="flex w-full flex-col items-end gap-2 sm:w-72">
              <div className="flex flex-wrap items-center justify-end gap-1">
                <button
                  type="button"
                  aria-pressed={config.timeOverrideHour === null}
                  onClick={() => updateComposerAtmosphereConfig({ timeOverrideHour: null })}
                  className={cn(
                    "inline-flex cursor-pointer items-center rounded-full border px-2 py-0.5 text-2xs font-medium transition-colors",
                    config.timeOverrideHour === null
                      ? "border-primary/60 bg-primary/10 text-foreground shadow-2xs"
                      : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                >
                  {gt`Auto`}
                </button>
                {SOLAR_TIME_PRESETS.map((preset) => {
                  const selected =
                    config.timeOverrideHour !== null &&
                    Math.abs(config.timeOverrideHour - preset.hour) < 0.15;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        updateComposerAtmosphereConfig({ timeOverrideHour: preset.hour })
                      }
                      className={cn(
                        "inline-flex cursor-pointer items-center rounded-full border px-2 py-0.5 text-2xs font-medium transition-colors",
                        selected
                          ? "border-primary/60 bg-primary/10 text-foreground shadow-2xs"
                          : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                      )}
                    >
                      {m(TIME_PRESET_LABELS[preset.id])}
                    </button>
                  );
                })}
              </div>
              <div className="flex w-full items-center gap-2.5">
                <input
                  type="range"
                  className="settings-slider min-w-0 flex-1"
                  min={0}
                  max={23.75}
                  step={0.25}
                  value={Math.min(23.75, Math.round(effectivePreviewHour * 4) / 4)}
                  style={timeSliderStyle}
                  aria-label={gt`Window sunlight time`}
                  onChange={(event) => {
                    const next = Number.parseFloat(event.currentTarget.value);
                    if (Number.isFinite(next)) {
                      updateComposerAtmosphereConfig({ timeOverrideHour: next });
                    }
                  }}
                />
                <output className="min-w-16 rounded-md bg-muted px-2 py-1 text-center font-mono text-2xs font-medium tabular-nums text-foreground">
                  {config.timeOverrideHour === null
                    ? gt`Auto`
                    : formatClockHour(config.timeOverrideHour)}
                </output>
              </div>
            </div>
          }
        />
      ) : null}

      {config.weatherMode === "auto" ? (
        <>
          <SettingsRow
            devicePreference
            title={gt`Weather city`}
            description={
              cityStatus === "not-found"
                ? gt`Could not detect your city automatically. Pick one manually from the list.`
                : weatherSummary
            }
            control={
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <Popover
                  open={cityPickerOpen}
                  onOpenChange={(open) => {
                    setCityPickerOpen(open);
                    if (!open) setCitySearch("");
                  }}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={cityStatus === "busy"}
                        aria-label={gt`Choose weather city`}
                        className="w-full justify-between sm:w-48"
                      />
                    }
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                      <MapPinIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{currentCityLabel ?? gt`Choose city…`}</span>
                    </span>
                    <ChevronsUpDownIcon className="size-3.5 shrink-0 opacity-60" />
                  </PopoverTrigger>
                  <PopoverPopup align="end" padding="none" width="md" className="overflow-hidden">
                    <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
                      <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <input
                        type="text"
                        autoFocus
                        value={citySearch}
                        onChange={(event) => {
                          setCitySearch(event.currentTarget.value);
                          if (cityStatus === "not-found") setCityStatus("idle");
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && searchResults[0]) {
                            event.preventDefault();
                            void applySelectedCity(searchResults[0]);
                          }
                        }}
                        placeholder={gt`Search any city (e.g. Shanghai, Tokyo)…`}
                        aria-label={gt`Search weather city`}
                        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/70"
                      />
                      {searchingCities ? <Spinner size="sm" /> : null}
                    </div>

                    {citySearch.trim() === "" ? (
                      <div className="border-b border-border/60 px-3 py-2.5">
                        <div className="mb-1.5 text-2xs font-medium text-muted-foreground">
                          {gt`Popular cities`}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {quickCities.map((city) => {
                            const selected = config.city?.name === city.name;
                            return (
                              <button
                                key={city.id}
                                type="button"
                                onClick={() => void applySelectedCity(city)}
                                className={cn(
                                  "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                                  selected
                                    ? "border-primary/60 bg-primary/10 font-medium text-foreground"
                                    : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:bg-accent/60 hover:text-foreground",
                                )}
                              >
                                {city.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    <div className="max-h-56 overflow-y-auto p-1.5">
                      {searchResults.length > 0 ? (
                        searchResults.map((candidate) => {
                          const isCurrent =
                            config.city !== null &&
                            Math.abs(config.city.latitude - candidate.latitude) < 0.1 &&
                            Math.abs(config.city.longitude - candidate.longitude) < 0.1;
                          return (
                            <button
                              key={candidate.id}
                              type="button"
                              onClick={() => void applySelectedCity(candidate)}
                              className={cn(
                                "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent",
                                isCurrent && "bg-accent/70 font-medium",
                              )}
                            >
                              <span className="min-w-0 truncate text-foreground">
                                {candidate.name}
                              </span>
                              <span className="inline-flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
                                {candidate.region ? <span>{candidate.region}</span> : null}
                                {isCurrent ? <CheckIcon className="size-3.5 text-primary" /> : null}
                              </span>
                            </button>
                          );
                        })
                      ) : (
                        <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                          {searchingCities
                            ? gt`Searching cities…`
                            : gt`No matching cities found. Try another spelling.`}
                        </div>
                      )}
                    </div>
                  </PopoverPopup>
                </Popover>
                {config.city ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={cityStatus === "busy" || weatherStatus === "loading"}
                    onClick={() => void handleRefreshWeather()}
                    aria-label={gt`Refresh live weather`}
                  >
                    <RefreshCwIcon
                      className={cn(
                        "size-3.5",
                        (cityStatus === "busy" || weatherStatus === "loading") && "animate-spin",
                      )}
                    />
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cityStatus === "busy"}
                  onClick={() => void handleAutoDetectCity()}
                  title={gt`Auto-detect city`}
                  aria-label={gt`Auto-detect city`}
                >
                  {cityStatus === "busy" ? (
                    <Spinner size="sm" />
                  ) : (
                    <LocateFixedIcon className="size-3.5" />
                  )}
                </Button>
              </div>
            }
          />
          <SettingsRow
            devicePreference
            title={gt`Holiday atmosphere overrides`}
            description={gt`Automatically switch to winter snow for Winter Solstice & Christmas, warm filigree for Lunar New Year, and moonlight for Mid-Autumn.`}
            control={
              <Switch
                checked={config.holidayOverride}
                onCheckedChange={(checked) =>
                  updateComposerAtmosphereConfig({ holidayOverride: Boolean(checked) })
                }
                aria-label={gt`Holiday atmosphere overrides`}
              />
            }
          />
        </>
      ) : null}

      <SettingsRow
        devicePreference
        title={gt`Composer working glow`}
        description={gt`Orbit a silky light ribbon around the composer border while the agent works; smoothly fades out when idle.`}
        control={
          <Switch
            checked={config.glowEnabled}
            onCheckedChange={(checked) =>
              updateComposerAtmosphereConfig({ glowEnabled: Boolean(checked) })
            }
            aria-label={gt`Composer working glow`}
          />
        }
      />

      {config.glowEnabled ? (
        <>
          <SettingsRow
            devicePreference
            title={gt`Glow palette`}
            description={gt`Choose the color spectrum for the orbiting composer border glow.`}
            control={
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {GLOW_PALETTE_OPTIONS.map((option) => {
                  const selected = config.glowPalette === option.id;
                  const label = m(option.label);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => updateComposerAtmosphereConfig({ glowPalette: option.id })}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                        selected
                          ? "border-primary/60 bg-primary/10 text-foreground shadow-2xs"
                          : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                      )}
                    >
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ background: option.swatch }}
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            }
          />

          <SettingsRow
            devicePreference
            title={gt`Glow speed`}
            description={gt`Adjust how fast the light ribbon orbits around the composer border.`}
            control={
              <div className="flex w-full items-center gap-3 sm:w-52">
                <input
                  type="range"
                  className="settings-slider min-w-0 flex-1"
                  min={MIN_COMPOSER_GLOW_SPEED}
                  max={MAX_COMPOSER_GLOW_SPEED}
                  step={0.05}
                  value={config.glowSpeed}
                  style={speedSliderStyle}
                  aria-label={gt`Glow speed`}
                  onChange={(event) => {
                    const next = Number.parseFloat(event.currentTarget.value);
                    if (Number.isFinite(next)) {
                      updateComposerAtmosphereConfig({ glowSpeed: next });
                    }
                  }}
                />
                <output className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground">
                  {config.glowSpeed.toFixed(2)}x
                </output>
              </div>
            }
          />

          <SettingsRow
            devicePreference
            title={gt`Glow thickness`}
            description={gt`Adjust the visual weight of the orbiting light ribbon around the composer border.`}
            control={
              <div className="flex w-full items-center gap-3 sm:w-52">
                <input
                  type="range"
                  className="settings-slider min-w-0 flex-1"
                  min={MIN_COMPOSER_GLOW_THICKNESS}
                  max={MAX_COMPOSER_GLOW_THICKNESS}
                  step={5}
                  value={config.glowThickness}
                  style={thicknessSliderStyle}
                  aria-label={gt`Glow thickness`}
                  onChange={(event) => {
                    const next = Number.parseFloat(event.currentTarget.value);
                    if (Number.isFinite(next)) {
                      updateComposerAtmosphereConfig({ glowThickness: next });
                    }
                  }}
                />
                <output className="min-w-12 rounded-md bg-muted px-2 py-1 text-center font-mono text-xs font-medium tabular-nums text-foreground">
                  {config.glowThickness}%
                </output>
              </div>
            }
          />

          <SettingsRow
            devicePreference
            title={gt`Idle context horizon`}
            description={gt`Show a whisper-thin hairline along the bottom bezel while idle that warms gently when context usage climbs above 65%.`}
            control={
              <Switch
                checked={config.glowContextHorizon}
                onCheckedChange={(checked) =>
                  updateComposerAtmosphereConfig({ glowContextHorizon: Boolean(checked) })
                }
                aria-label={gt`Idle context horizon`}
              />
            }
          />

          <SettingsRow
            devicePreference
            title={gt`Preview glow`}
            description={gt`Show the rotating border glow even while idle so you can inspect palettes and speed directly in chat.`}
            control={
              <Button
                size="sm"
                variant={config.glowPreview ? "default" : "outline"}
                onClick={() => updateComposerAtmosphereConfig({ glowPreview: !config.glowPreview })}
              >
                {config.glowPreview ? (
                  <>
                    <SquareIcon className="size-3" />
                    {gt`Stop preview`}
                  </>
                ) : (
                  <>
                    <PlayIcon className="size-3" />
                    {gt`Preview glow`}
                  </>
                )}
              </Button>
            }
          />
        </>
      ) : null}

      <SettingsRow
        devicePreference
        title={gt`Sidebar silent radar`}
        description={gt`Keep the sidebar monochrome and borderless: a gliding hairline while running, a single warm amber bead when approval is needed, and a pearl dot for newly completed threads.`}
        control={
          <Switch
            checked={config.sidebarRadarEnabled}
            onCheckedChange={(checked) =>
              updateComposerAtmosphereConfig({ sidebarRadarEnabled: Boolean(checked) })
            }
            aria-label={gt`Sidebar silent radar`}
          />
        }
      />

      {config.sidebarRadarEnabled ? (
        <>
          <SettingsRow
            devicePreference
            title={gt`Sidebar running style`}
            description={gt`Choose how running threads subtly signal activity in the sidebar without colored boxes.`}
            control={
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {SIDEBAR_RADAR_STYLE_OPTIONS.map(([id, label]) => {
                  const selected = config.sidebarRadarStyle === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => updateComposerAtmosphereConfig({ sidebarRadarStyle: id })}
                      className={cn(
                        "inline-flex cursor-pointer items-center rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                        selected
                          ? "border-primary/60 bg-primary/10 text-foreground shadow-2xs"
                          : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                      )}
                    >
                      {m(label)}
                    </button>
                  );
                })}
              </div>
            }
          />

          <SettingsRow
            devicePreference
            title={gt`Sidebar filament tint`}
            description={gt`Keep the running filament cool monochrome or softly echo the composer glow palette.`}
            control={
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {SIDEBAR_RADAR_TINT_OPTIONS.map(([id, label]) => {
                  const selected = config.sidebarRadarTint === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => updateComposerAtmosphereConfig({ sidebarRadarTint: id })}
                      className={cn(
                        "inline-flex cursor-pointer items-center rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                        selected
                          ? "border-primary/60 bg-primary/10 text-foreground shadow-2xs"
                          : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                      )}
                    >
                      {m(label)}
                    </button>
                  );
                })}
              </div>
            }
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
