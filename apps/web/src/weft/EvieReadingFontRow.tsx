import { useGT } from "gt-react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { cn } from "../lib/utils";
import {
  type ReadingFontStyle,
  updateComposerAtmosphereConfig,
  useComposerAtmosphereConfig,
} from "./composerAtmosphereConfig";

const EDITORIAL_PREVIEW_FONT =
  '"New York", ui-serif, Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", serif';
const WORKBENCH_PREVIEW_FONT =
  '"Inter Variable", "PingFang SC", "Hiragino Sans GB", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

export function EvieReadingFontRow() {
  const gt = useGT();
  const config = useComposerAtmosphereConfig();
  const active: ReadingFontStyle = config.readingFontStyle;

  const options: ReadonlyArray<{
    readonly id: ReadingFontStyle;
    readonly title: string;
    readonly subtitle: string;
    readonly sample: string;
    readonly fontFamily: string;
  }> = [
    {
      id: "workbench",
      title: gt`Modern workbench`,
      subtitle: gt`Inter Variable + PingFang SC`,
      sample: gt`Clean sans-serif across UI and long answers`,
      fontFamily: WORKBENCH_PREVIEW_FONT,
    },
    {
      id: "editorial",
      title: gt`Editorial serif`,
      subtitle: gt`Sans UI + serif long-form reading`,
      sample: gt`Bookish serif prose paired with crisp UI controls`,
      fontFamily: EDITORIAL_PREVIEW_FONT,
    },
  ];

  return (
    <SettingsRow
      devicePreference
      title={gt`Reading typography preset`}
      description={gt`Choose between crisp modern sans-serif or editorial serif for long conversation replies.`}
      control={
        <div
          role="radiogroup"
          aria-label={gt`Reading typography preset`}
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
                  style={{ fontFamily: option.fontFamily }}
                  className="line-clamp-2 text-xs leading-snug text-foreground/85"
                >
                  {option.sample}
                </span>
                <span className="text-2xs text-muted-foreground">{option.subtitle}</span>
              </button>
            );
          })}
        </div>
      }
    />
  );
}
