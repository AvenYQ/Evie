import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { useComputerNames } from "../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { textDirection } from "../../../../apps/web/src/textDirection.ts";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import {
  botStatusToAvatarState,
  resolveBotAvatarConfig,
  type BotAvatarState,
} from "./avatar/avatarCatalog.ts";
import { useBots, useBotStatus } from "./botData.tsx";
import { setBotWorkbenchDismissed } from "./botWorkbenchPref.ts";

const BOT_STAGE_INSPECTOR_SURFACE_ID = "bot.inspector";
const BOT_STAGE_SIZE_STORAGE_KEY = "evie:bot-chat-stage-size:v2";

export const BOT_STAGE_MIN_SIZE = 44;
export const BOT_STAGE_MAX_SIZE = 80;
export const BOT_STAGE_DEFAULT_SIZE = 58;

export const BOT_STAGE_SIZE_PRESETS = {
  s: 44,
  m: 58,
  l: 80,
} as const;

export type BotStageSizePreset = keyof typeof BOT_STAGE_SIZE_PRESETS;

let cachedStageSize: number | null = null;
const stageSizeListeners = new Set<() => void>();

function clampStageSize(value: number): number {
  if (!Number.isFinite(value)) return BOT_STAGE_DEFAULT_SIZE;
  return Math.max(BOT_STAGE_MIN_SIZE, Math.min(BOT_STAGE_MAX_SIZE, Math.round(value)));
}

function readPersistedStageSize(): number {
  if (cachedStageSize !== null) return cachedStageSize;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(BOT_STAGE_SIZE_STORAGE_KEY);
      if (raw !== null) {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed)) {
          cachedStageSize = clampStageSize(parsed);
          return cachedStageSize;
        }
      }
    } catch {
      // Ignore storage access errors in restricted environments.
    }
  }
  cachedStageSize = BOT_STAGE_DEFAULT_SIZE;
  return cachedStageSize;
}

export function setBotStageAvatarSize(nextSize: number) {
  const clamped = clampStageSize(nextSize);
  if (clamped === cachedStageSize) return;
  cachedStageSize = clamped;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(BOT_STAGE_SIZE_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage write errors in private contexts.
    }
  }
  for (const listener of stageSizeListeners) {
    listener();
  }
}

export function resetBotStageSizeForTests() {
  cachedStageSize = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(BOT_STAGE_SIZE_STORAGE_KEY);
    } catch {
      // Ignore storage errors in tests.
    }
  }
  for (const listener of stageSizeListeners) {
    listener();
  }
}

function subscribeStageSize(listener: () => void): () => void {
  stageSizeListeners.add(listener);
  return () => {
    stageSizeListeners.delete(listener);
  };
}

export function useBotStageAvatarSize(): readonly [number, (next: number) => void] {
  const size = useSyncExternalStore(
    subscribeStageSize,
    readPersistedStageSize,
    () => BOT_STAGE_DEFAULT_SIZE,
  );
  return [size, setBotStageAvatarSize] as const;
}

export function presetForStageSize(size: number): BotStageSizePreset {
  if (size <= 50) return "s";
  if (size <= 68) return "m";
  return "l";
}

export function botStageTopClearancePx(size: number): number {
  switch (presetForStageSize(size)) {
    case "s":
      return 72;
    case "m":
      return 86;
    case "l":
      return 108;
  }
}

function stageGlowColor(avatarState: BotAvatarState, botColor: string): string {
  switch (avatarState) {
    case "thinking":
    case "working":
      return "#38bdf8";
    case "waiting":
      return "#f59e0b";
    case "done":
      return "#10b981";
    case "blocked":
      return "#f43f5e";
    case "idle":
      return botColor;
  }
}

function stageStatusDotClass(avatarState: BotAvatarState): string | null {
  switch (avatarState) {
    case "thinking":
    case "working":
      return "bg-sky-500 animate-pulse motion-reduce:animate-none";
    case "waiting":
      return "bg-amber-500 animate-pulse motion-reduce:animate-none";
    case "blocked":
      return "bg-rose-500";
    case "done":
    case "idle":
      return null;
  }
}

let inspectorPreloadPromise: Promise<unknown> | null = null;
function preloadInspectorPanel() {
  if (inspectorPreloadPromise !== null) return;
  inspectorPreloadPromise = import("./BotInspectorPanel.tsx").catch(() => {
    inspectorPreloadPromise = null;
  });
}

/**
 * Compact S / M / L segmented control mounted inside the right sidebar
 * (`BotInspectorPanel` & `BotRoomRosterPanel`) to keep the floating top canvas pure.
 */
export function BotStageSizeControl({
  size: sizeProp,
  onChange: onChangeProp,
  className,
}: {
  readonly size?: number | undefined;
  readonly onChange?: ((nextSize: number) => void) | undefined;
  readonly className?: string | undefined;
}) {
  const isZh = useIsZhLocale();
  const [storedSize, setStoredSize] = useBotStageAvatarSize();
  const size = sizeProp ?? storedSize;
  const onChange = onChangeProp ?? setStoredSize;
  const activePreset = presetForStageSize(clampStageSize(size));

  return (
    <div
      role="radiogroup"
      aria-label={zhEn(isZh, "悬浮头像尺寸", "Floating avatar size")}
      data-testid="bot-stage-size-control"
      className={cn(
        "inline-flex items-center rounded-full border border-border/60 bg-muted/55 p-0.5",
        className,
      )}
    >
      {(
        [
          ["s", zhEn(isZh, "小", "S")],
          ["m", zhEn(isZh, "中", "M")],
          ["l", zhEn(isZh, "大", "L")],
        ] as const
      ).map(([presetId, label]) => {
        const selected = activePreset === presetId;
        return (
          <button
            key={presetId}
            type="button"
            role="radio"
            aria-checked={selected}
            data-testid={`bot-stage-size-${presetId}`}
            onClick={() => onChange(BOT_STAGE_SIZE_PRESETS[presetId])}
            className={cn(
              "flex h-5.5 min-w-6.5 cursor-pointer items-center justify-center rounded-full px-2 text-[11.5px] font-medium transition-colors",
              selected
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export interface BotChatStageViewProps {
  readonly bot: Bot;
  readonly avatarState: BotAvatarState;
  readonly statusLabel?: string | null | undefined;
  readonly machineLabel?: string | null | undefined;
  readonly inspectorOpen: boolean;
  readonly workbenchLabel: string;
  readonly avatarSize: number;
  readonly onToggleInspector: () => void;
}

/** Floating Muse-style Bot stage: avatar + frosted name capsule only, zero timeline compression. */
export function BotChatStageView({
  bot,
  avatarState,
  statusLabel = null,
  machineLabel = null,
  inspectorOpen,
  workbenchLabel,
  avatarSize,
  onToggleInspector,
}: BotChatStageViewProps) {
  const clampedSize = clampStageSize(avatarSize);
  const activePreset = presetForStageSize(clampedSize);
  const resolved = resolveBotAvatarConfig(bot.agent.id, bot.appearance);
  const glowColor = stageGlowColor(avatarState, resolved.color);
  const statusDotClass = stageStatusDotClass(avatarState);
  const isActiveAura =
    avatarState === "working" || avatarState === "thinking" || avatarState === "waiting";

  const tooltipSummary = [statusLabel, machineLabel, workbenchLabel]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(" · ");

  return (
    <section
      data-bot-stage-header="true"
      data-bot-stage-floating="true"
      data-bot-stage-size={String(clampedSize)}
      data-bot-stage-size-preset={activePreset}
      data-bot-stage-state={avatarState}
      data-testid="bot-chat-stage"
      aria-label={bot.agent.name}
      className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-2.5 select-none"
    >
      <div className="pointer-events-auto relative flex flex-col items-center [-webkit-app-region:no-drag]">
        <div
          aria-hidden
          data-bot-stage-ambient-mist="true"
          className="pointer-events-none absolute -inset-x-5 -top-2 bottom-2 rounded-full"
        />
        <div
          className="relative flex items-center justify-center drop-shadow-[0_3px_8px_rgba(15,23,42,0.12)]"
          style={{ width: clampedSize, height: clampedSize }}
        >
          {avatarState !== "idle" ? (
            <div
              aria-hidden
              style={{
                background: `radial-gradient(circle, ${glowColor}34 0%, ${glowColor}12 48%, transparent 74%)`,
              }}
              className={cn(
                "pointer-events-none absolute -inset-2.5 rounded-full transition-opacity duration-300",
                isActiveAura && "animate-pulse motion-reduce:animate-none",
              )}
            />
          ) : null}
          <BotAvatar
            botId={bot.agent.id}
            appearance={bot.appearance}
            size={clampedSize}
            state={avatarState}
            live
            interactive
            brushable={clampedSize >= 44}
          />
        </div>

        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                data-testid="bot-stage-workbench-toggle"
                data-frosted-capsule="true"
                data-active={inspectorOpen ? "true" : undefined}
                aria-pressed={inspectorOpen}
                onPointerEnter={preloadInspectorPanel}
                onFocus={preloadInspectorPanel}
                onClick={onToggleInspector}
                className={cn(
                  "group/capsule relative z-10 inline-flex max-w-48 cursor-pointer items-center gap-1 rounded-full py-[3px] pr-2 pl-2.5 text-[11.5px] leading-tight font-medium tracking-tight text-foreground/92 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  clampedSize <= 48 ? "-mt-1" : "-mt-1.5",
                )}
                dir={textDirection(bot.agent.name)}
              />
            }
          >
            {statusDotClass ? (
              <span
                aria-hidden
                data-testid="bot-stage-status-dot"
                className={cn("mr-0.5 size-1.5 shrink-0 rounded-full", statusDotClass)}
              />
            ) : null}
            <span className="truncate">{bot.agent.name}</span>
            <ChevronRightIcon
              aria-hidden
              data-testid="bot-stage-capsule-chevron"
              strokeWidth={2.2}
              className={cn(
                "size-3 shrink-0 text-muted-foreground/65 transition-all duration-150 group-hover/capsule:text-foreground/85",
                inspectorOpen
                  ? "rotate-180 text-foreground/80 group-hover/capsule:-translate-x-0.5"
                  : "group-hover/capsule:translate-x-0.5",
              )}
            />
          </TooltipTrigger>
          <TooltipPopup side="bottom">{tooltipSummary}</TooltipPopup>
        </Tooltip>
      </div>
    </section>
  );
}

function BotChatStageConnected({
  environmentId,
  bot,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const gt = useGT();
  const m = useMessages();
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, bot.threadId),
    [environmentId, bot.threadId],
  );
  const chatKey = scopedThreadKey(threadRef);
  const panelState = useRightPanelStore((state) => state.byThreadKey[chatKey]);
  const openFeature = useRightPanelStore((state) => state.openFeature);
  const closePanel = useRightPanelStore((state) => state.close);
  const inspectorSurfaceId = `feature:${BOT_STAGE_INSPECTOR_SURFACE_ID}`;
  const inspectorOpen =
    panelState?.isOpen === true && panelState.activeSurfaceId === inspectorSurfaceId;

  const toggleInspector = useCallback(() => {
    if (inspectorOpen) {
      setBotWorkbenchDismissed(chatKey, true);
      closePanel(threadRef);
      return;
    }
    setBotWorkbenchDismissed(chatKey, false);
    openFeature(threadRef, BOT_STAGE_INSPECTOR_SURFACE_ID);
  }, [chatKey, closePanel, inspectorOpen, openFeature, threadRef]);

  const status = useBotStatus(environmentId, bot);
  const avatarState = botStatusToAvatarState(status.label?.kind);
  const computerNames = useComputerNames();
  const machineLabel = computerNames.size > 1 ? (computerNames.get(environmentId) ?? null) : null;
  const [avatarSize] = useBotStageAvatarSize();
  const statusText = status.label && status.label.kind !== "draft" ? m(status.label.label) : null;

  return (
    <BotChatStageView
      bot={bot}
      avatarState={avatarState}
      statusLabel={statusText}
      machineLabel={machineLabel}
      inspectorOpen={inspectorOpen}
      workbenchLabel={gt`Bot settings & cockpit`}
      avatarSize={avatarSize}
      onToggleInspector={toggleInspector}
    />
  );
}

/**
 * Mounted inside `ChatView`'s `<ProductChatSubheader />` slot.
 * Renders nothing on ordinary threads; on Bot chats, floats the Muse-style avatar & frosted
 * name capsule over the top of the conversation without compressing message height.
 */
export function BotChatStageHeader({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const { bots, loaded, enabled } = useBots(environmentId);
  const bot = useMemo(
    () =>
      enabled && loaded
        ? (bots.find((candidate) => candidate.threadId === threadId) ?? null)
        : null,
    [bots, enabled, loaded, threadId],
  );
  if (bot === null) return null;
  return <BotChatStageConnected environmentId={environmentId} bot={bot} />;
}
