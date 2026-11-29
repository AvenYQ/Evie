import { useGT } from "gt-react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { Switch } from "../components/ui/switch";
import { useShowSidebarBots } from "./sidebarBotsVisibility";

/** The Appearance row that brings the sidebar's Bots section back. */
export function SidebarBotsSetting() {
  const gt = useGT();
  const [shown, setShown] = useShowSidebarBots();
  return (
    <SettingsRow
      devicePreference
      title={gt("Show bots in the sidebar")}
      description={gt("List your bots above projects in the sidebar.")}
      control={
        <Switch
          checked={shown}
          onCheckedChange={(checked) => setShown(Boolean(checked))}
          aria-label={gt("Show bots in the sidebar")}
        />
      }
    />
  );
}
