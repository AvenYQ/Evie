import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";

import { SettingResetButton, SettingsRow } from "../components/settings/settingsLayout";
import { useSearchableSetting } from "../components/settings/settingsSearch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { Switch } from "../components/ui/switch";

export function WeftTextGenerationSettingsRows() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  return (
    <>
      <SettingsRow
        {...setting("blur-in-text")}
        description={<T>Reply text sharpens in character by character.</T>}
        resetAction={
          settings.blurInTextEnabled !== DEFAULT_CLIENT_SETTINGS.blurInTextEnabled ? (
            <SettingResetButton
              ariaLabel={gt("Reset blur-in text to default")}
              onClick={() =>
                updateSettings({ blurInTextEnabled: DEFAULT_CLIENT_SETTINGS.blurInTextEnabled })
              }
            />
          ) : null
        }
        control={
          <Switch
            checked={settings.blurInTextEnabled}
            onCheckedChange={(checked) => updateSettings({ blurInTextEnabled: Boolean(checked) })}
            aria-label={gt("Blur-in text")}
          />
        }
      />
      <SettingsRow
        {...setting("animated-caret")}
        description={<T>The caret glides with a short trail and breathes when you pause.</T>}
        resetAction={
          settings.animatedCaretEnabled !== DEFAULT_CLIENT_SETTINGS.animatedCaretEnabled ? (
            <SettingResetButton
              ariaLabel={gt("Reset animated caret to default")}
              onClick={() =>
                updateSettings({
                  animatedCaretEnabled: DEFAULT_CLIENT_SETTINGS.animatedCaretEnabled,
                })
              }
            />
          ) : null
        }
        control={
          <Switch
            checked={settings.animatedCaretEnabled}
            onCheckedChange={(checked) =>
              updateSettings({ animatedCaretEnabled: Boolean(checked) })
            }
            aria-label={gt("Animated caret")}
          />
        }
      />
    </>
  );
}
