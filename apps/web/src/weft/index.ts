import "./evie-streaming-reveal.css";
import "./sidebar-compact.css";
import "./weft.css";
import { startWeftBootScene } from "./bootScene";

// Only a real page documents itself; tests and non-DOM importers load this module too.
const pageRoot = typeof document === "undefined" ? null : document.documentElement;

if (pageRoot) {
  pageRoot.dataset.weft = "";
  const stopBootScene = startWeftBootScene();
  import.meta.hot?.dispose(stopBootScene);
}
