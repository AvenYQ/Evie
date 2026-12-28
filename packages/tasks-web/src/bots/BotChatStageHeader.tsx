import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { isMsg, useGT, useMessages } from "gt-react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
  SlidersHorizontalIcon,
  UserRoundIcon,
} from "lucide-react";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { cn } from "../../../../apps/web/src/lib/utils.ts";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { useComputerNames } from "../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import type { ThreadStatusLabelKind } from "../../../../apps/web/src/sidebarThreadRow/ThreadStatusLabel.tsx";
import { textDirection } from "../../../../apps/web/src/textDirection.ts";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { BotAvatar } from "./avatar/BotAvatar.tsx";
import {
  botStatusToAvatarState,
  resolveBotAvatarConfig,
  type BotAvatarState,
} from "./avatar/avatarCatalog.ts";
import { useBots, useBotStatus } from "./botData.tsx";
import { isActiveBotTaskRunStatus, type BotCharacterState } from "./botStatus.ts";
import { setBotWorkbenchDismissed } from "./botWorkbenchPref.ts";

const BOT_STAGE_INSPECTOR_SURFACE_ID = "bot.inspector";
const BOT_STAGE_SIZE_STORAGE_KEY = "evie:bot-chat-stage-size";

export const BOT_STAGE_MIN_SIZE = 36;
export const BOT_STAGE_MAX_SIZE = 132;
export const BOT_STAGE_COMPACT_THRESHOLD = 48;
export const BOT_STAGE_DEFAULT_SIZE = 96;

export const BOT_STAGE_SIZE_PRESETS = {
  s: 36,
  m: 68,
  l: 96,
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
  if (size <= BOT_STAGE_COMPACT_THRESHOLD) return "s";
  if (size < 82) return "m";
  return "l";
}

const STAGE_STATUS_ICONS: Record<ThreadStatusLabelKind, typeof CircleDashedIcon> = {
  preparing: CircleDashedIcon,
  working: CircleDashedIcon,
  waiting: CircleDotDashedIcon,
  approval: ShieldQuestionIcon,
  input: MessageCircleQuestionIcon,
  request: UserRoundIcon,
  done: CircleCheckIcon,
  failed: CircleAlertIcon,
  limited: CircleAlertIcon,
};

function StageStatusIcon({ kind }: { readonly kind: ThreadStatusLabelKind }) {
  const Icon = STAGE_STATUS_ICONS[kind];
  const spinning = kind === "working" || kind === "preparing";
  return (
    <Icon
      aria-hidden
      className={cn(
        "size-3 shrink-0",
        spinning && "animate-[spin_2.2s_linear_infinite] motion-reduce:animate-none",
      )}
    />
  );
}

function statusPillToneClass(avatarState: BotAvatarState): string {
  switch (avatarState) {
    case "thinking":
    case "working":
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
    case "waiting":
      return "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "done":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
    case "blocked":
      return "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300";
    case "idle":
      return "border-border/60 bg-muted/50 text-muted-foreground";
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

function stageQueueBadge(bot: Bot, state: BotCharacterState): string | null {
  if (state === "idle") return null;
  const count = bot.openTaskCount ?? 0;
  const activeBg = isActiveBotTaskRunStatus(bot.latestTaskRun?.status) ? 1 : 0;
  const activeRefusal = activeBg === 0 && bot.notStartedTask != null ? 1 : 0;
  const extra = Math.max(0, count - activeBg - activeRefusal);
  if (state === "waiting") {
    return count > 1 ? String(count) : null;
  }
  return extra > 0 ? `+${String(extra)}` : null;
}

function formatStageStatusDetail(
  bot: Bot,
  rawDetail: string | null,
  m: ReturnType<typeof useMessages>,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (!rawDetail) return null;
  const notStartedReason = bot.notStartedTask?.reason.trim();
  if (notStartedReason && rawDetail === notStartedReason) {
    if (notStartedReason.includes("task's project is not one of its projects")) {
      return gt`Task not started: this task's project isn't in the bot's allowed projects. Add it in Bot settings.`;
    }
    return gt`Task not started: ${{ reason: notStartedReason }}`;
  }
  if (isMsg(rawDetail)) return m(rawDetail);
  if (!rawDetail.includes("{") && !rawDetail.includes("}")) {
    try {
      return m(rawDetail);
    } catch {
      return rawDetail;
    }
  }
  return rawDetail;
}

let inspectorPreloadPromise: Promise<unknown> | null = null;
function preloadInspectorPanel() {
  if (inspectorPreloadPromise !== null) return;
  inspectorPreloadPromise = import("./BotInspectorPanel.tsx").catch(() => {
    inspectorPreloadPromise = null;
  });
}

export interface BotChatStageViewProps {
  readonly bot: Bot;
  readonly avatarState: BotAvatarState;
  readonly statusKind?: ThreadStatusLabelKind | null | undefined;
  readonly statusLabel?: string | null | undefined;
  readonly statusDetail?: string | null | undefined;
  readonly queueBadge?: string | null | undefined;
  readonly machineLabel?: string | null | undefined;
  readonly inspectorOpen: boolean;
  readonly workbenchLabel: string;
  readonly avatarSize: number;
  readonly onAvatarSizeChange: (nextSize: number) => void;
  readonly onToggleInspector: () => void;
}

/**
 * Muse-inspired integrated Bot Stage mounted directly inside the Bot chat canvas:
 * - Lives on the exact same `bg-background` surface as the conversation timeline (zero border boxes or frosted glass).
 * - Displays an enlarged, interactive live Bot avatar that clearly expresses thinking / working / waiting / done / blocked states.
 * - Supports continuous bottom-edge vertical drag resizing (36px–132px) plus instant S / M / L presets.
 */
export function BotChatStageView({
  bot,
  avatarState,
  statusKind = null,
  statusLabel = null,
  statusDetail = null,
  queueBadge = null,
  machineLabel = null,
  inspectorOpen,
  workbenchLabel,
  avatarSize,
  onAvatarSizeChange,
  onToggleInspector,
}: BotChatStageViewProps) {
  const isZh = useIsZhLocale();
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ readonly y: number; readonly size: number } | null>(null);

  const clampedSize = clampStageSize(avatarSize);
  const isCompact = clampedSize <= BOT_STAGE_COMPACT_THRESHOLD;
  const activePreset = presetForStageSize(clampedSize);
  const resolved = resolveBotAvatarConfig(bot.agent.id, bot.appearance);
  const glowColor = stageGlowColor(avatarState, resolved.color);
  const roleSubtitle = bot.agent.config.role?.trim() || null;

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragOriginRef.current = { y: event.clientY, size: clampedSize };
      setDragging(true);
    },
    [clampedSize],
  );

  const handleResizePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const origin = dragOriginRef.current;
      if (!origin) return;
      const dy = event.clientY - origin.y;
      onAvatarSizeChange(clampStageSize(origin.size + dy));
    },
    [onAvatarSizeChange],
  );

  const handleResizePointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const handleResizeDoubleClick = useCallback(() => {
    onAvatarSizeChange(isCompact ? BOT_STAGE_SIZE_PRESETS.l : BOT_STAGE_SIZE_PRESETS.s);
  }, [isCompact, onAvatarSizeChange]);

  const sizeControls = (
    <div
      className={cn(
        "inline-flex items-center gap-1 transition-opacity duration-150",
        isCompact || dragging || inspectorOpen
          ? "opacity-100"
          : "opacity-45 group-hover/bot-stage:opacity-100 group-focus-within/bot-stage:opacity-100",
      )}
    >
      <div
        role="radiogroup"
        aria-label={zhEn(isZh, "头像尺寸", "Avatar size")}
        className="inline-flex items-center rounded-full border border-border/60 bg-card p-0.5"
      >
        {(
          [
            ["s", "S"],
            ["m", "M"],
            ["l", "L"],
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
              onClick={() => onAvatarSizeChange(BOT_STAGE_SIZE_PRESETS[presetId])}
              className={cn(
                "flex h-5 min-w-5 cursor-pointer items-center justify-center rounded-full px-1.5 text-[10px] font-medium transition-colors",
                selected
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          );
        })}
      </div>

      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-testid="bot-stage-cockpit-button"
              aria-label={workbenchLabel}
              aria-pressed={inspectorOpen}
              onPointerEnter={preloadInspectorPanel}
              onFocus={preloadInspectorPanel}
              onClick={onToggleInspector}
              className={cn(
                "inline-flex size-6.5 cursor-pointer items-center justify-center rounded-full border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                inspectorOpen
                  ? "border-border bg-accent text-foreground"
                  : "border-border/60 bg-card text-muted-foreground hover:border-border hover:bg-accent hover:text-foreground",
              )}
            />
          }
        >
          <SlidersHorizontalIcon aria-hidden className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup side="bottom">
          {machineLabel ? `${workbenchLabel} · ${machineLabel}` : workbenchLabel}
        </TooltipPopup>
      </Tooltip>
    </div>
  );

  const statusIndicator =
    statusLabel !== null && statusKind !== null ? (
      <div
        data-testid="bot-stage-status"
        data-bot-stage-status-kind={statusKind}
        className={cn(
          "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
          statusPillToneClass(avatarState),
        )}
      >
        <StageStatusIcon kind={statusKind} />
        <span className="truncate">{statusLabel}</span>
        {queueBadge ? (
          <span className="rounded-full bg-current/12 px-1.5 py-0 text-[10px] tabular-nums">
            {queueBadge}
          </span>
        ) : null}
        {statusDetail && statusDetail !== statusLabel ? (
          <>
            <span aria-hidden className="opacity-45">
              ·
            </span>
            <span className="max-w-52 truncate font-normal opacity-85">{statusDetail}</span>
          </>
        ) : null}
      </div>
    ) : roleSubtitle ? (
      <p
        data-testid="bot-stage-role"
        className="max-w-md truncate text-xs text-muted-foreground/80"
      >
        {roleSubtitle}
      </p>
    ) : null;

  return (
    <section
      data-bot-stage-header="true"
      data-bot-stage-mode={isCompact ? "compact" : "expanded"}
      data-bot-stage-size={String(clampedSize)}
      data-bot-stage-state={avatarState}
      data-testid="bot-chat-stage"
      aria-label={bot.agent.name}
      className="group/bot-stage relative z-20 shrink-0 bg-background select-none"
    >
      {isCompact ? (
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 pt-2 pb-1.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="relative flex shrink-0 items-center justify-center">
              {avatarState !== "idle" ? (
                <div
                  aria-hidden
                  style={{
                    background: `radial-gradient(circle, ${glowColor}42 0%, ${glowColor}14 52%, transparent 76%)`,
                  }}
                  className={cn(
                    "pointer-events-none absolute -inset-1.5 rounded-full",
                    (avatarState === "working" || avatarState === "thinking") &&
                      "animate-pulse motion-reduce:animate-none",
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
                brushable={false}
              />
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <button
                type="button"
                data-testid="bot-stage-workbench-toggle"
                aria-pressed={inspectorOpen}
                onPointerEnter={preloadInspectorPanel}
                onFocus={preloadInspectorPanel}
                onClick={onToggleInspector}
                className="cursor-pointer truncate text-sm font-semibold tracking-tight text-foreground outline-none transition-colors hover:text-foreground/80 focus-visible:underline"
                dir={textDirection(bot.agent.name)}
              >
                {bot.agent.name}
              </button>
              {statusIndicator}
            </div>
          </div>

          <div className="shrink-0">{sizeControls}</div>
        </div>
      ) : (
        <div className="relative mx-auto flex w-full max-w-3xl flex-col items-center px-4 pt-2.5 pb-1.5 text-center">
          <div className="absolute top-2.5 right-4 z-10">{sizeControls}</div>

          <div
            className="relative flex items-center justify-center"
            style={{ width: clampedSize + 12, height: clampedSize + 12 }}
          >
            {avatarState !== "idle" ? (
              <div
                aria-hidden
                style={{
                  background: `radial-gradient(circle, ${glowColor}38 0%, ${glowColor}14 48%, transparent 74%)`,
                }}
                className={cn(
                  "pointer-events-none absolute -inset-3 rounded-full transition-opacity duration-300",
                  (avatarState === "working" ||
                    avatarState === "thinking" ||
                    avatarState === "waiting") &&
                    "animate-pulse motion-reduce:animate-none",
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
              brushable={clampedSize >= 64}
            />
          </div>

          <div className="mt-1 flex max-w-full flex-col items-center gap-1">
            <button
              type="button"
              data-testid="bot-stage-workbench-toggle"
              aria-pressed={inspectorOpen}
              onPointerEnter={preloadInspectorPanel}
              onFocus={preloadInspectorPanel}
              onClick={onToggleInspector}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-0.5 text-[15px] font-semibold tracking-tight text-foreground outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
              dir={textDirection(bot.agent.name)}
            >
              <span className="truncate">{bot.agent.name}</span>
              {machineLabel ? (
                <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.25 text-[10px] font-normal text-muted-foreground">
                  {machineLabel}
                </span>
              ) : null}
            </button>
            {statusIndicator}
          </div>
        </div>
      )}

      {/* Muse-inspired subtle bottom drag handle to continuously resize the avatar stage */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={zhEn(
          isZh,
          "上下拖动调整机器人头像大小，双击切换紧凑视图",
          "Drag vertically to resize bot avatar, double-click to toggle compact mode",
        )}
        aria-valuemin={BOT_STAGE_MIN_SIZE}
        aria-valuemax={BOT_STAGE_MAX_SIZE}
        aria-valuenow={clampedSize}
        tabIndex={0}
        data-testid="bot-stage-resize-handle"
        style={{ minHeight: 12 }}
        onPointerDown={handleResizePointerDown}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        onDoubleClick={handleResizeDoubleClick}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            onAvatarSizeChange(clampedSize - 16);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            onAvatarSizeChange(clampedSize + 16);
          }
        }}
        className="flex h-3 w-full cursor-ns-resize items-center justify-center outline-none focus-visible:bg-muted/40"
      >
        <span
          aria-hidden
          className={cn(
            "h-1 w-9 rounded-full bg-border transition-opacity duration-150",
            dragging ? "opacity-100" : "opacity-0 group-hover/bot-stage:opacity-80",
          )}
        />
      </div>

      {/* Soft bottom fade scrim so scrolled timeline messages glide cleanly underneath the stage */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -bottom-5 z-10 h-5 bg-gradient-to-b from-background via-background/75 to-transparent"
      />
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
  const [avatarSize, setAvatarSize] = useBotStageAvatarSize();
  const statusText = status.label ? m(status.label.label) : null;
  const detailText = formatStageStatusDetail(bot, status.detail, m, gt);
  const queueBadge = stageQueueBadge(bot, status.state);

  const statusKind = status.label && status.label.kind !== "draft" ? status.label.kind : null;

  return (
    <BotChatStageView
      bot={bot}
      avatarState={avatarState}
      statusKind={statusKind}
      statusLabel={statusText}
      statusDetail={detailText}
      queueBadge={queueBadge}
      machineLabel={machineLabel}
      inspectorOpen={inspectorOpen}
      workbenchLabel={gt`Bot settings & cockpit`}
      avatarSize={avatarSize}
      onAvatarSizeChange={setAvatarSize}
      onToggleInspector={toggleInspector}
    />
  );
}

/**
 * Mounted inside `ChatView`'s `<ProductChatSubheader />` slot.
 * Renders nothing on ordinary threads; on Bot permanent chats, renders the integrated Muse-style
 * enlarged avatar & live task-status stage directly at the top of the conversation surface.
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
