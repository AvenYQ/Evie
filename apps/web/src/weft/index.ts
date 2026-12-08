import "./evie-assist.css";
import "./evie-streaming-reveal.css";
import "./sidebar-compact.css";
import "./weft.css";
import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { startWeftBootScene } from "./bootScene";
import { setCometCaretEnabled, startCometCaret } from "./cometCaret";
import { startComposerAtmosphere } from "./composerAtmosphere";
import { startPlatenComposer } from "./platenComposer";
import { startPromptSuggestionMotion } from "./promptSuggestionMotion";
import { startSidebarRadar } from "./sidebarRadar";

// Only a real page documents itself; tests and non-DOM importers load this module too.
const pageRoot = typeof document === "undefined" ? null : document.documentElement;

if (pageRoot) {
  pageRoot.dataset.weft = "";
  const stopBootScene = startWeftBootScene();
  const stopCometCaret = startCometCaret({
    enabled: getClientSettings().animatedCaretEnabled,
  });
  const stopComposerAtmosphere = startComposerAtmosphere();
  const stopPlatenComposer = startPlatenComposer();
  const stopPromptSuggestionMotion = startPromptSuggestionMotion();
  const stopSidebarRadar = startSidebarRadar();
  const unsubscribeCaretSettings = subscribeClientSettings(() => {
    setCometCaretEnabled(getClientSettings().animatedCaretEnabled);
  });
  import.meta.hot?.dispose(() => {
    unsubscribeCaretSettings();
    stopBootScene();
    stopCometCaret();
    stopComposerAtmosphere();
    stopPlatenComposer();
    stopPromptSuggestionMotion();
    stopSidebarRadar();
  });
}
