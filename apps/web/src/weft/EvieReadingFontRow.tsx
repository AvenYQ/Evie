import { useGT } from "gt-react";

import { SettingsRow } from "../components/settings/settingsLayout";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { cn } from "../lib/utils";
import {
  CLAUDE_SERIF_FONT_CHOICES,
  DEFAULT_CLAUDE_SERIF_FONT_STACK,
  type ReadingFontStyle,
  resolveClaudeSerifFontStack,
  updateComposerAtmosphereConfig,
  useComposerAtmosphereConfig,
} from "./composerAtmosphereConfig";

const UNIFIED_PREVIEW_FONT =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Inter Variable", "Segoe UI", system-ui, sans-serif';

export function EvieReadingFontRow() {
  const gt = useGT();
  const config = useComposerAtmosphereConfig();
  const active: ReadingFontStyle = config.readingFontStyle;
  const activeSerifStack = resolveClaudeSerifFontStack(config.claudeSerifFont);

  const options: ReadonlyArray<{
    readonly id: ReadingFontStyle;
    readonly title: string;
    readonly boundary: string;
    readonly sample: string;
    readonly fontFamily: string;
  }> = [
    {
      id: "workbench",
      title: gt`Unified modern`,
      boundary: gt`UI, composer, prompts & AI replies share one sans font`,
      sample: gt`Clean long-form sans across every panel (arm64 · 40ic)`,
      fontFamily: UNIFIED_PREVIEW_FONT,
    },
    {
      id: "editorial",
      title: gt`Claude classic`,
      boundary: gt`Sans UI, composer & user prompts; serif AI replies only`,
      sample: gt`Literary serif for AI replies with lining figures (arm64)`,
      fontFamily: activeSerifStack || DEFAULT_CLAUDE_SERIF_FONT_STACK,
    },
  ];

  const selectedChoice =
    CLAUDE_SERIF_FONT_CHOICES.find((choice) => choice.id === config.claudeSerifFont) ??
    CLAUDE_SERIF_FONT_CHOICES[0];

  return (
    <>
      <SettingsRow
        devicePreference
        title={gt`Typography mode`}
        description={gt`Strict font boundaries prevent mixed typefaces across panels. Code and terminal always use your monospace font.`}
        control={
          <div
            role="radiogroup"
            aria-label={gt`Typography mode`}
            data-testid="evie-reading-font-picker"
            className="grid w-full grid-cols-1 gap-2 sm:w-88 sm:grid-cols-2"
          >
            {options.map((option) => {
              const selected = active === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`evie-reading-font-${option.id}`}
                  onClick={() => updateComposerAtmosphereConfig({ readingFontStyle: option.id })}
                  className={cn(
                    "flex cursor-pointer flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    selected
                      ? "border-primary/60 bg-primary/8 text-foreground shadow-2xs"
                      : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:bg-accent/40 hover:text-foreground",
                  )}
                >
                  <span className="text-xs font-medium text-foreground">{option.title}</span>
                  <span
                    style={{
                      fontFamily: option.fontFamily,
                      fontVariantNumeric: "lining-nums",
                    }}
                    className="line-clamp-2 text-xs leading-snug text-foreground/85"
                  >
                    {option.sample}
                  </span>
                  <span className="text-2xs leading-snug text-muted-foreground">
                    {option.boundary}
                  </span>
                </button>
              );
            })}
          </div>
        }
      />
      {active === "editorial" ? (
        <SettingsRow
          devicePreference
          title={gt`AI reply serif font`}
          description={gt`Applies only to AI replies and the empty greeting. Sidebar, composer, user bubbles, and thinking traces stay sans-serif.`}
          control={
            <Select
              value={selectedChoice.id || "__default__"}
              onValueChange={(next) => {
                if (typeof next !== "string") return;
                updateComposerAtmosphereConfig({
                  claudeSerifFont: next === "__default__" ? "" : next,
                });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-56"
                aria-label={gt`AI reply serif font`}
                data-testid="evie-claude-serif-select"
              >
                <SelectValue>
                  {selectedChoice.id === "" ? gt`Default (Charter / Songti)` : selectedChoice.id}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {CLAUDE_SERIF_FONT_CHOICES.map((choice) => (
                  <SelectItem
                    hideIndicator
                    key={choice.id || "__default__"}
                    value={choice.id || "__default__"}
                  >
                    <span
                      style={{
                        fontFamily: choice.stack,
                        fontVariantNumeric: "lining-nums",
                      }}
                    >
                      {choice.id === "" ? gt`Default (Charter / Songti)` : choice.id}
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      ) : null}
    </>
  );
}
