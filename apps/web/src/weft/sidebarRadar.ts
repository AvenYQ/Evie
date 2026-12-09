import "./sidebar-radar.css";
import {
  getComposerAtmosphereConfig,
  subscribeComposerAtmosphereConfig,
  type ComposerAtmosphereConfig,
  type ComposerGlowPalette,
} from "./composerAtmosphereConfig";
import {
  observeWeftThemeChanges,
  resolveThemeColorRgb,
  type Rgb,
  WEFT_SUGGESTION_ACCENT_PROPS,
} from "./themeTokens";

export type SidebarRadarThreadState = "working" | "approval" | "unread";

export function resolveSidebarRadarState(
  status: string,
  isUnread: boolean,
  isActive: boolean,
): SidebarRadarThreadState | undefined {
  if (status === "approval" || status === "input" || status === "request") {
    return "approval";
  }
  if (status === "working" || status === "preparing") {
    return "working";
  }
  if (isUnread && !isActive) {
    return "unread";
  }
  return undefined;
}

const ROW_SELECTOR = "[data-app-sidebar] [data-sidebar-row]";
const LAYER_ATTR = "data-weft-radar-layer";
const DISSOLVE_DURATION_MS = 480;

const FOLLOW_PALETTE_PAIR: Readonly<
  Record<Exclude<ComposerGlowPalette, "theme">, readonly [Rgb, Rgb]>
> = {
  gemini: [
    { r: 99, g: 102, b: 241 },
    { r: 225, g: 75, b: 128 },
  ],
  aurora: [
    { r: 34, g: 211, b: 238 },
    { r: 167, g: 139, b: 250 },
  ],
  prism: [
    { r: 56, g: 189, b: 248 },
    { r: 244, g: 114, b: 182 },
  ],
  neon: [
    { r: 6, g: 182, b: 212 },
    { r: 236, g: 72, b: 153 },
  ],
};

function rgba(c: Rgb, a: number): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${a.toFixed(3)})`;
}

function resolveRailPair(config: ComposerAtmosphereConfig, isDark: boolean): readonly [Rgb, Rgb] {
  if (config.sidebarRadarTint === "monochrome") {
    return isDark
      ? [
          { r: 203, g: 213, b: 225 },
          { r: 148, g: 163, b: 184 },
        ]
      : [
          { r: 100, g: 116, b: 139 },
          { r: 71, g: 85, b: 105 },
        ];
  }
  if (config.glowPalette === "theme") {
    const accent = resolveThemeColorRgb(WEFT_SUGGESTION_ACCENT_PROPS, "sidebar-radar-rail");
    const soft: Rgb = {
      r: Math.min(255, Math.round(accent.r + (255 - accent.r) * 0.36)),
      g: Math.min(255, Math.round(accent.g + (255 - accent.g) * 0.36)),
      b: Math.min(255, Math.round(accent.b + (255 - accent.b) * 0.36)),
    };
    return [accent, soft];
  }
  return FOLLOW_PALETTE_PAIR[config.glowPalette];
}

function applyRootRadarAttributes(doc: Document, config: ComposerAtmosphereConfig): void {
  const rootEl = doc.documentElement;
  const isDark = rootEl.classList.contains("dark");
  rootEl.dataset.weftSidebarRadar = config.sidebarRadarEnabled ? "on" : "off";
  rootEl.dataset.weftRadarStyle = config.sidebarRadarStyle;
  rootEl.dataset.weftRadarTint = config.sidebarRadarTint;

  const [c1, c2] = resolveRailPair(config, isDark);
  const monochrome = config.sidebarRadarTint === "monochrome";
  rootEl.style.setProperty(
    "--weft-rail-c1",
    rgba(c1, monochrome ? (isDark ? 0.56 : 0.45) : isDark ? 0.72 : 0.56),
  );
  rootEl.style.setProperty(
    "--weft-rail-c2",
    rgba(c2, monochrome ? (isDark ? 0.72 : 0.58) : isDark ? 0.68 : 0.5),
  );
  rootEl.style.setProperty("--weft-rail-mist", rgba(c1, isDark ? 0.065 : 0.042));
  rootEl.style.setProperty("--weft-rail-mist-strong", rgba(c1, isDark ? 0.115 : 0.068));
}

function ensureLayer(row: HTMLElement, doc: Document): HTMLElement {
  const existing = row.querySelector<HTMLElement>(`:scope > [${LAYER_ATTR}="true"]`);
  if (existing) return existing;
  const layer = doc.createElement("span");
  layer.className = "weft-radar-layer";
  layer.dataset.weftRadarLayer = "true";
  layer.setAttribute("aria-hidden", "true");
  // Append rather than prepend so decorative spans never shift :first-child layout hooks.
  row.append(layer);
  return layer;
}

function removeLayer(row: HTMLElement): void {
  row.querySelector<HTMLElement>(`:scope > [${LAYER_ATTR}="true"]`)?.remove();
}

export function startSidebarRadar(root: Document = document): () => void {
  const observerTarget = root.body ?? root.documentElement;
  const prevStateByRow = new WeakMap<HTMLElement, string | undefined>();
  const dissolveTimers = new Map<HTMLElement, number>();
  let reconcileRaf: number | null = null;
  let disposed = false;

  const scheduleCleanupAfterDissolve = (row: HTMLElement): void => {
    const existingTimer = dissolveTimers.get(row);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
    }
    row.dataset.weftRadarDissolving = "true";
    ensureLayer(row, root);
    const timer = window.setTimeout(() => {
      dissolveTimers.delete(row);
      delete row.dataset.weftRadarDissolving;
      if (disposed || !row.isConnected) return;
      if (!row.dataset.weftRadarState) {
        removeLayer(row);
      }
    }, DISSOLVE_DURATION_MS);
    dissolveTimers.set(row, timer);
  };

  const reconcile = (): void => {
    if (reconcileRaf !== null) {
      window.cancelAnimationFrame(reconcileRaf);
      reconcileRaf = null;
    }
    if (disposed) return;

    const config = getComposerAtmosphereConfig();
    applyRootRadarAttributes(root, config);

    const rows = root.querySelectorAll<HTMLElement>(ROW_SELECTOR);
    for (const row of rows) {
      const nextState = row.dataset.weftRadarState;
      const prevState = prevStateByRow.get(row);
      prevStateByRow.set(row, nextState);

      if (!config.sidebarRadarEnabled) {
        delete row.dataset.weftRadarDissolving;
        removeLayer(row);
        continue;
      }

      if (prevState === "unread" && nextState === undefined) {
        scheduleCleanupAfterDissolve(row);
        continue;
      }

      if (nextState === "working") {
        ensureLayer(row, root);
      } else if (row.dataset.weftRadarDissolving !== "true") {
        removeLayer(row);
      }
    }
  };

  const scheduleReconcile = (): void => {
    if (disposed || reconcileRaf !== null) return;
    reconcileRaf = window.requestAnimationFrame(() => {
      reconcileRaf = null;
      if (!disposed) reconcile();
    });
  };

  const isOwnedNode = (node: Node): boolean =>
    node instanceof HTMLElement && node.dataset.weftRadarLayer === "true";

  const observer =
    typeof MutationObserver === "function" && observerTarget
      ? new MutationObserver((records) => {
          for (const record of records) {
            if (isOwnedNode(record.target)) continue;
            if (record.type === "attributes") {
              scheduleReconcile();
              return;
            }
            for (const added of record.addedNodes) {
              if (!isOwnedNode(added)) {
                scheduleReconcile();
                return;
              }
            }
          }
        })
      : null;

  if (observer && observerTarget) {
    observer.observe(observerTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-weft-radar-state"],
    });
  }

  const unobserveTheme = observeWeftThemeChanges(() => {
    if (!disposed) {
      applyRootRadarAttributes(root, getComposerAtmosphereConfig());
    }
  });

  const unsubscribeConfig = subscribeComposerAtmosphereConfig(() => {
    if (!disposed) reconcile();
  });

  reconcile();

  return () => {
    disposed = true;
    if (reconcileRaf !== null) window.cancelAnimationFrame(reconcileRaf);
    observer?.disconnect();
    unobserveTheme();
    unsubscribeConfig();
    for (const [row, timer] of dissolveTimers) {
      window.clearTimeout(timer);
      delete row.dataset.weftRadarDissolving;
    }
    dissolveTimers.clear();
    for (const layer of root.querySelectorAll<HTMLElement>(`[${LAYER_ATTR}="true"]`)) {
      layer.remove();
    }
    delete root.documentElement.dataset.weftSidebarRadar;
    delete root.documentElement.dataset.weftRadarStyle;
    delete root.documentElement.dataset.weftRadarTint;
    root.documentElement.style.removeProperty("--weft-rail-c1");
    root.documentElement.style.removeProperty("--weft-rail-c2");
    root.documentElement.style.removeProperty("--weft-rail-mist");
    root.documentElement.style.removeProperty("--weft-rail-mist-strong");
  };
}
