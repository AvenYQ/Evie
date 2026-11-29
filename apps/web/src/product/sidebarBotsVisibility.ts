import * as Schema from "effect/Schema";

import { useLocalStorage } from "../hooks/useLocalStorage";

/** Whether the sidebar lists the Bots section, per device. Off until turned on in Settings. */
const SHOW_SIDEBAR_BOTS_KEY = "evie:sidebar:show-bots";

export function useShowSidebarBots() {
  return useLocalStorage(SHOW_SIDEBAR_BOTS_KEY, false, Schema.Boolean);
}
