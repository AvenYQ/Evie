import { useGT } from "gt-react";
import { EyeIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { cn } from "../lib/utils";
import {
  type ComposerAtmosphereConfig,
  type ComposerGlowPalette,
} from "./composerAtmosphereConfig";

type PreviewComposerState = "working" | "approval" | "completing" | "idle";

const PALETTE_STOPS: Readonly<Record<ComposerGlowPalette, ReadonlyArray<string>>> = {
  gemini: ["#6366f1", "#e14b80", "#f96c3e", "#f5b42a", "#7dd3a0", "#38bdf8", "#6366f1"],
  aurora: ["#22d3ee", "#34d399", "#60a5fa", "#a78bfa", "#22d3ee"],
  prism: ["#38bdf8", "#818cf8", "#f472b6", "#fb923c", "#facc15", "#4ade80", "#38bdf8"],
  neon: ["#06b6d4", "#ec4899", "#a855f7", "#3b82f6", "#06b6d4"],
  theme: ["#94a3b8", "#6366f1", "#cbd5e1", "#6366f1", "#94a3b8"],
};

const SIDEBAR_TINT_SWATCH: Readonly<Record<ComposerGlowPalette, readonly [string, string]>> = {
  gemini: ["rgba(129, 140, 248, 0.72)", "rgba(56, 189, 248, 0.42)"],
  aurora: ["rgba(52, 211, 153, 0.72)", "rgba(34, 211, 238, 0.42)"],
  prism: ["rgba(244, 114, 182, 0.72)", "rgba(129, 140, 248, 0.42)"],
  neon: ["rgba(168, 85, 247, 0.75)", "rgba(6, 182, 212, 0.44)"],
  theme: ["rgba(148, 163, 184, 0.72)", "rgba(148, 163, 184, 0.36)"],
};

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Interactive miniature studio inside Appearance Settings so users can inspect
 * glow palette, speed, thickness, approval seam, completion bloom, context horizon,
 * and Scheme A sidebar radar in real time without leaving Settings.
 */
export function ComposerAtmospherePreview({
  config,
}: {
  readonly config: ComposerAtmosphereConfig;
}) {
  const gt = useGT();
  const [composerState, setComposerState] = useState<PreviewComposerState>("working");
  const [unreadCleared, setUnreadCleared] = useState(false);
  const [unreadDissolving, setUnreadDissolving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bloomStartRef = useRef(0);
  const dissolveTimerRef = useRef<number | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the unread dissolve timeout on unmount
  useEffect(() => {
    return () => {
      if (dissolveTimerRef.current !== null) {
        window.clearTimeout(dissolveTimerRef.current);
      }
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the imperative 2D canvas preview loop synced to live atmosphere settings
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let angle = 0;
    let lastTs = performance.now();
    if (bloomStartRef.current === 0) bloomStartRef.current = lastTs;
    const BLOOM_DURATION_MS = 1380;

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(120, Math.round(rect.width));
      const height = Math.max(64, Math.round(rect.height));
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const isDark = document.documentElement.classList.contains("dark");
      const thicknessScale = 0.45 + (config.glowThickness / 100) * 1.25;
      const pad = 4;
      const boxW = width - pad * 2;
      const boxH = height - pad * 2;
      const radius = 12;

      if (composerState === "working" && config.glowEnabled) {
        if (!reducedMotion) {
          angle += dt * config.glowSpeed * 2.15;
        }
        const stops = PALETTE_STOPS[config.glowPalette] ?? PALETTE_STOPS.gemini;
        const cx = width / 2;
        const cy = height / 2;
        const grad = ctx.createConicGradient(angle, cx, cy);
        const step = 1 / (stops.length - 1);
        stops.forEach((color, idx) => grad.addColorStop(idx * step, color));

        ctx.save();
        drawRoundedRectPath(ctx, pad, pad, boxW, boxH, radius);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 4.5 * thicknessScale;
        ctx.globalAlpha = isDark ? 0.34 : 0.28;
        ctx.filter = `blur(${(3.2 * thicknessScale).toFixed(1)}px)`;
        ctx.stroke();
        ctx.restore();

        ctx.save();
        drawRoundedRectPath(ctx, pad, pad, boxW, boxH, radius);
        ctx.strokeStyle = grad;
        ctx.lineWidth = Math.max(1.15, 2.0 * thicknessScale);
        ctx.globalAlpha = isDark ? 0.92 : 0.85;
        ctx.stroke();
        ctx.restore();
      } else if (composerState === "approval" && config.glowEnabled) {
        const pulse = reducedMotion ? 0.85 : 0.72 + 0.28 * Math.sin(now * 0.0028);
        const seamY = pad + 26;
        const arcW = boxW * 0.68;
        const x0 = width / 2 - arcW / 2;
        const x1 = width / 2 + arcW / 2;

        const halo = ctx.createLinearGradient(x0, seamY, x1, seamY);
        halo.addColorStop(0, "rgba(217, 155, 67, 0)");
        halo.addColorStop(0.25, `rgba(217, 155, 67, ${(0.28 * pulse).toFixed(3)})`);
        halo.addColorStop(0.5, `rgba(245, 200, 120, ${(0.52 * pulse).toFixed(3)})`);
        halo.addColorStop(0.75, `rgba(217, 155, 67, ${(0.28 * pulse).toFixed(3)})`);
        halo.addColorStop(1, "rgba(217, 155, 67, 0)");

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x0, seamY);
        ctx.lineTo(x1, seamY);
        ctx.strokeStyle = halo;
        ctx.lineWidth = 6 * Math.max(0.75, thicknessScale);
        ctx.filter = "blur(4px)";
        ctx.stroke();
        ctx.restore();

        const core = ctx.createLinearGradient(x0, seamY, x1, seamY);
        core.addColorStop(0, "rgba(217, 155, 67, 0)");
        core.addColorStop(0.28, `rgba(229, 173, 86, ${(0.72 * pulse).toFixed(3)})`);
        core.addColorStop(0.5, `rgba(255, 232, 182, ${(0.95 * pulse).toFixed(3)})`);
        core.addColorStop(0.72, `rgba(229, 173, 86, ${(0.72 * pulse).toFixed(3)})`);
        core.addColorStop(1, "rgba(217, 155, 67, 0)");

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x0, seamY);
        ctx.lineTo(x1, seamY);
        ctx.strokeStyle = core;
        ctx.lineWidth = Math.max(1.4, 2.0 * thicknessScale);
        ctx.stroke();
        ctx.restore();
      } else if (composerState === "completing" && config.glowEnabled) {
        const rawT = reducedMotion
          ? 0.45
          : ((now - bloomStartRef.current) % (BLOOM_DURATION_MS + 650)) / BLOOM_DURATION_MS;
        const p = Math.min(1, rawT);
        const fade = p < 0.16 ? p / 0.16 : Math.pow(Math.max(0, 1 - (p - 0.16) / 0.84), 1.55);
        if (fade > 0.01) {
          const cx = width / 2;
          const cy = pad + 1;
          const spread = 16 + boxW * 0.46 * (1 - Math.pow(1 - p, 2.2));
          const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, spread);
          grad.addColorStop(0, `rgba(255, 255, 255, ${(0.72 * fade).toFixed(3)})`);
          grad.addColorStop(0.35, `rgba(110, 231, 183, ${(0.52 * fade).toFixed(3)})`);
          grad.addColorStop(0.72, `rgba(56, 189, 248, ${(0.22 * fade).toFixed(3)})`);
          grad.addColorStop(1, "rgba(110, 231, 183, 0)");

          ctx.save();
          drawRoundedRectPath(ctx, pad, pad, boxW, boxH, radius);
          ctx.strokeStyle = grad;
          ctx.lineWidth = Math.max(1.5, 2.6 * thicknessScale);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, 3.2 + 12 * p, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.restore();
        }
      } else if (composerState === "idle" && config.glowContextHorizon) {
        const y = height - pad - 1;
        const x0 = pad + 14;
        const x1 = width - pad - 14;
        const fillW = (x1 - x0) * 0.74;
        const grad = ctx.createLinearGradient(x0, y, x0 + fillW, y);
        grad.addColorStop(0, "rgba(217, 155, 67, 0.18)");
        grad.addColorStop(0.55, "rgba(229, 173, 86, 0.68)");
        grad.addColorStop(1, "rgba(245, 200, 120, 0.14)");
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + fillW, y);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
      if (!reducedMotion && composerState !== "idle") {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [
    composerState,
    config.glowContextHorizon,
    config.glowEnabled,
    config.glowPalette,
    config.glowSpeed,
    config.glowThickness,
  ]);

  const [railPrimary, railSecondary] =
    config.sidebarRadarTint === "follow"
      ? (SIDEBAR_TINT_SWATCH[config.glowPalette] ?? SIDEBAR_TINT_SWATCH.gemini)
      : [
          "color-mix(in srgb, var(--foreground) 48%, transparent)",
          "color-mix(in srgb, var(--foreground) 18%, transparent)",
        ];

  const handleClickUnreadRow = () => {
    if (unreadCleared || unreadDissolving) return;
    setUnreadDissolving(true);
    dissolveTimerRef.current = window.setTimeout(() => {
      setUnreadDissolving(false);
      setUnreadCleared(true);
      dissolveTimerRef.current = null;
    }, 480);
  };

  const stateTabs: ReadonlyArray<readonly [PreviewComposerState, string]> = [
    ["working", gt`Working`],
    ["approval", gt`Approval`],
    ["completing", gt`Complete`],
    ["idle", gt`Idle`],
  ];

  return (
    <div
      data-weft-atmosphere-preview-studio="true"
      className="my-2 overflow-hidden rounded-xl border border-border/70 bg-muted/25 p-3"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <EyeIcon className="size-3.5 text-primary" aria-hidden="true" />
          <span>{gt`Live interactive preview`}</span>
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {stateTabs.map(([id, label]) => {
            const active = composerState === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                data-weft-preview-state-btn={id}
                onClick={() => {
                  setComposerState(id);
                  if (id === "completing") bloomStartRef.current = performance.now();
                }}
                className={cn(
                  "cursor-pointer rounded-full px-2.5 py-0.5 text-2xs font-medium transition-colors",
                  active
                    ? "bg-foreground/10 text-foreground"
                    : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,0.92fr)_minmax(0,1.18fr)]">
        {/* Left: Scheme A quiet monochrome sidebar preview */}
        <div
          className="flex flex-col justify-between rounded-lg border border-border/60 bg-background/75 p-2"
          style={
            {
              "--weft-rail-a": railPrimary,
              "--weft-rail-b": railSecondary,
            } as CSSProperties
          }
        >
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-3xs font-medium tracking-wide text-muted-foreground/75 uppercase">
              {gt`Sidebar radar`}
            </span>
            {unreadCleared ? (
              <button
                type="button"
                onClick={() => setUnreadCleared(false)}
                className="inline-flex cursor-pointer items-center gap-1 text-3xs text-muted-foreground hover:text-foreground"
              >
                <RotateCcwIcon className="size-2.5" aria-hidden="true" />
                <span>{gt`Reset unread`}</span>
              </button>
            ) : null}
          </div>

          <div className="space-y-1">
            {/* Running row */}
            <div
              data-weft-preview-sidebar-row="working"
              className="relative flex h-7 items-center justify-between overflow-hidden rounded-md px-2 text-xs text-foreground/90"
            >
              {config.sidebarRadarEnabled ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-md"
                  style={
                    config.sidebarRadarStyle === "hairline"
                      ? {
                          background: `linear-gradient(0deg, color-mix(in srgb, ${railSecondary} 32%, transparent) 0%, transparent 45%)`,
                        }
                      : config.sidebarRadarStyle === "mist"
                        ? {
                            background: `radial-gradient(ellipse 80% 90% at 30% 50%, color-mix(in srgb, ${railPrimary} 14%, transparent), transparent 72%)`,
                          }
                        : undefined
                  }
                >
                  {config.sidebarRadarStyle === "hairline" ? (
                    <span
                      className="absolute right-2 bottom-0 left-2 rounded-full"
                      style={{
                        height: 1.5,
                        background: `linear-gradient(90deg, transparent 0%, ${railPrimary} 50%, transparent 100%)`,
                      }}
                    />
                  ) : config.sidebarRadarStyle === "left-bar" ? (
                    <span
                      className="absolute top-1.5 bottom-1.5 left-0.5 w-0.5 rounded-full"
                      style={{
                        background: `linear-gradient(180deg, transparent 0%, ${railPrimary} 50%, transparent 100%)`,
                      }}
                    />
                  ) : null}
                </span>
              ) : null}
              <span className="relative z-10 truncate">{gt`Refactoring glow engine`}</span>
              <span className="relative z-10 text-3xs text-muted-foreground/65">
                {config.sidebarRadarEnabled ? "" : gt`Working`}
              </span>
            </div>

            {/* Approval row: single 6px warm amber jewel bead */}
            <div
              data-weft-preview-sidebar-row="approval"
              className="relative flex h-7 items-center justify-between rounded-md px-2 text-xs text-foreground/90"
            >
              <span className="truncate">{gt`Deploy migration check`}</span>
              {config.sidebarRadarEnabled ? (
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: "rgb(217, 155, 67)",
                    boxShadow: "0 0 8px rgba(217, 155, 67, 0.55)",
                  }}
                />
              ) : (
                <span className="text-3xs text-warning">{gt`Approval`}</span>
              )}
            </div>

            {/* Unread completed row: 600 weight + single frosted pearl dot, click to dissolve */}
            <button
              type="button"
              data-weft-preview-sidebar-row="unread"
              onClick={handleClickUnreadRow}
              className="relative flex h-7 w-full cursor-pointer items-center justify-between overflow-hidden rounded-md px-2 text-left text-xs transition-colors hover:bg-accent/40"
            >
              {unreadDissolving ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-md opacity-60 transition-opacity duration-500"
                  style={{
                    background:
                      "radial-gradient(circle at 92% 50%, rgba(110, 231, 183, 0.24), transparent 65%)",
                  }}
                />
              ) : null}
              <span
                className={cn(
                  "truncate",
                  !unreadCleared && config.sidebarRadarEnabled
                    ? "font-semibold text-foreground"
                    : "text-foreground/80",
                )}
              >
                {gt`Audit auth middleware`}
              </span>
              {!unreadCleared && config.sidebarRadarEnabled ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full bg-foreground/55 transition-all duration-300",
                    unreadDissolving && "scale-150 opacity-0",
                  )}
                />
              ) : null}
            </button>
          </div>
        </div>

        {/* Right: Miniature double-bezel composer canvas preview */}
        <div className="relative flex min-h-28 flex-col justify-center rounded-lg border border-border/60 bg-background/85 p-2.5">
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 size-full"
          />
          <div className="relative z-10 overflow-hidden rounded-lg border border-border/50 bg-card/85 shadow-2xs">
            {composerState === "approval" ? (
              <div className="flex items-center justify-between border-b border-border/40 bg-muted/35 px-2.5 py-1.5 text-2xs">
                <span className="truncate font-medium text-foreground/85">
                  {gt`Allow running verification script?`}
                </span>
                <span className="shrink-0 rounded-full bg-foreground/10 px-2 py-0.5 text-3xs font-medium text-foreground">
                  {gt`Allow`}
                </span>
              </div>
            ) : null}
            <div className="px-2.5 py-2">
              <div className="text-xs text-muted-foreground/80">
                {composerState === "working"
                  ? gt`Agent is orbiting cleanly around the composer…`
                  : composerState === "approval"
                    ? gt`Warm champagne arc breathes along the seam…`
                    : composerState === "completing"
                      ? gt`1.38s pearlescent bloom settles softly to idle…`
                      : gt`74% context · hairline warms gently at bottom bezel`}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="rounded-full bg-muted/80 px-2 py-0.5 font-mono text-3xs text-muted-foreground">
                  {config.glowThickness}% · {config.glowSpeed.toFixed(2)}x
                </span>
                <span className="size-5 rounded-full bg-foreground/12" aria-hidden="true" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
