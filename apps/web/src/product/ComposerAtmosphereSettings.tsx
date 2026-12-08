import type { CSSProperties } from "react";
import { useState } from "react";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { LocateFixedIcon, PlayIcon, SquareIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { cn } from "../lib/utils";
import {
  MAX_COMPOSER_GLOW_SPEED,
  MAX_COMPOSER_GLOW_THICKNESS,
  MIN_COMPOSER_GLOW_SPEED,
  MIN_COMPOSER_GLOW_THICKNESS,
  type ComposerGlowPalette,
  type ComposerWeatherMode,
  type SidebarRadarStyle,
  type SidebarRadarTint,
  updateComposerAtmosphereConfig,
  useComposerAtmosphereConfig,
} from "../weft/composerAtmosphereConfig";
import { ComposerAtmospherePreview } from "../weft/ComposerAtmospherePreview";
import {
  detectCityByIp,
  geocodeWeatherCity,
  refreshLiveWeather,
  useLiveWeatherSnapshot,
} from "../weft/composerWeatherService";

const WEATHER_MODE_OPTIONS: ReadonlyArray<readonly [ComposerWeatherMode, string | Msg]> = [
  ["auto", msg("Auto (city weather)")],
  ["holiday-only", msg("Holidays only")],
  ["snow", msg("Snow & frost crystals")],
  ["rain", msg("Rain & glass droplets")],
  ["thunderstorm", msg("Thunderstorm")],
  ["sunny", msg("Sunny window light")],
  ["night", msg("Starry night")],
  ["fog", msg("Morning mist")],
  ["sakura", msg("Spring sakura breeze")],
  ["autumn", msg("Autumn ginkgo breeze")],
  ["lunar", msg("Lunar New Year filigree")],
  ["midautumn", msg("Mid-Autumn moonlight")],
  ["off", msg("Off")],
];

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

  const [cityInput, setCityInput] = useState(config.city?.name ?? "");
  const [cityStatus, setCityStatus] = useState<"idle" | "busy" | "not-found">("idle");

  const activeModeEntry = WEATHER_MODE_OPTIONS.find(([value]) => value === config.weatherMode);
  const activeModeLabel = activeModeEntry ? m(activeModeEntry[1]) : m(WEATHER_MODE_OPTIONS[0]![1]);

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

  const handleCitySubmit = async () => {
    const query = cityInput.trim();
    if (!query) return;
    setCityStatus("busy");
    const resolved = await geocodeWeatherCity(query);
    if (!resolved) {
      setCityStatus("not-found");
      return;
    }
    setCityInput(resolved.name);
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
    setCityInput(detected.name);
    updateComposerAtmosphereConfig({ city: detected });
    await refreshLiveWeather({ force: true, cityOverride: detected });
    setCityStatus("idle");
  };

  const weatherSummary = weather
    ? gt`Current: ${{ city: weather.cityName }} · ${{ temp: `${weather.temperatureC}°C` }}`
    : config.city
      ? gt`Selected city: ${{ city: config.city.name }}`
      : gt`Automatically detects your city without system location prompts.`;

  return (
    <SettingsSection title={gt`Composer atmosphere & glow`}>
      {config.glowEnabled || config.sidebarRadarEnabled ? (
        <ComposerAtmospherePreview config={config} />
      ) : null}

      <SettingsRow
        devicePreference
        title={gt`Window-sill weather`}
        description={gt`Link the composer roof and glass corners to your local weather, seasonal breezes, or preview any scene manually.`}
        control={
          <div className="w-full sm:w-48">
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

      {config.weatherMode === "auto" ? (
        <>
          <SettingsRow
            devicePreference
            title={gt`Weather city`}
            description={
              cityStatus === "not-found"
                ? gt`Could not resolve that city right now. Check the name or try again.`
                : weatherSummary
            }
            control={
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <Input
                  size="sm"
                  value={cityInput}
                  onChange={(event) => {
                    setCityInput(event.currentTarget.value);
                    if (cityStatus === "not-found") setCityStatus("idle");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleCitySubmit();
                    }
                  }}
                  placeholder={gt`Enter city name`}
                  aria-label={gt`Weather city`}
                  className="w-full sm:w-36"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={cityStatus === "busy" || cityInput.trim() === ""}
                  onClick={() => void handleCitySubmit()}
                >
                  {gt`Apply`}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cityStatus === "busy"}
                  onClick={() => void handleAutoDetectCity()}
                  title={gt`Auto-detect city`}
                  aria-label={gt`Auto-detect city`}
                >
                  <LocateFixedIcon className="size-3.5" />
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
