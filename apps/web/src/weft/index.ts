import "./evie-assist.css";
import "./evie-streaming-reveal.css";
import "./timeline-motion.css";
import "./overview-stage.css";
import "./sidebar-compact.css";
import "./weft.css";
import "./t3-unified.css";
import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { startWeftBootScene } from "./bootScene";
import { setCometCaretEnabled, startCometCaret } from "./cometCaret";
import { startComposerAtmosphere } from "./composerAtmosphere";
import {
  getComposerAtmosphereConfig,
  subscribeComposerAtmosphereConfig,
  syncReadingFontAttribute,
} from "./composerAtmosphereConfig";
import { startPromptSuggestionMotion } from "./promptSuggestionMotion";
import { startSidebarRadar } from "./sidebarRadar";

// Only a real page documents itself; tests and non-DOM importers load this module too.
const pageRoot = typeof document === "undefined" ? null : document.documentElement;

if (pageRoot) {
  pageRoot.dataset.weft = "";
  const initialReading = getComposerAtmosphereConfig();
  syncReadingFontAttribute(initialReading.readingFontStyle, initialReading.claudeSerifFont);
  const stopBootScene = startWeftBootScene();
  const stopCometCaret = startCometCaret({
    enabled: getClientSettings().animatedCaretEnabled,
  });
  const stopComposerAtmosphere = startComposerAtmosphere();
  const stopPromptSuggestionMotion = startPromptSuggestionMotion();
  const stopSidebarRadar = startSidebarRadar();
  const unsubscribeCaretSettings = subscribeClientSettings(() => {
    setCometCaretEnabled(getClientSettings().animatedCaretEnabled);
  });
  const unsubscribeReadingFont = subscribeComposerAtmosphereConfig(() => {
    const nextReading = getComposerAtmosphereConfig();
    syncReadingFontAttribute(nextReading.readingFontStyle, nextReading.claudeSerifFont);
  });
  import.meta.hot?.dispose(() => {
    unsubscribeCaretSettings();
    unsubscribeReadingFont();
    stopBootScene();
    stopCometCaret();
    stopComposerAtmosphere();
    stopPromptSuggestionMotion();
    stopSidebarRadar();
  });
}
