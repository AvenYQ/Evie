import type {
  Bot,
  BotRoomDetail,
  BotRoomMemberView,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { ChevronRightIcon } from "lucide-react";

import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../../apps/web/src/components/ui/tooltip.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { textDirection } from "../../../../../apps/web/src/textDirection.ts";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import {
  presetForStageSize,
  useBotStageAvatarSize,
  type BotStageSizePreset,
} from "../BotChatStageHeader.tsx";
import { resolveMemberAccent, selectRoomStageMembers } from "./botRoomUtils.ts";

function findRecentBotSpeakerId(detail: BotRoomDetail): TaskAgentId | null {
  for (let i = detail.messages.length - 1; i >= 0; i -= 1) {
    const msg = detail.messages[i];
    if (msg && msg.kind === "bot" && msg.authorBotId) {
      return msg.authorBotId;
    }
  }
  return null;
}

function ensembleDimensions(
  preset: BotStageSizePreset,
  baseSize: number,
): {
  readonly heroSize: number;
  readonly flankerSize: number;
  readonly leftOverlapClass: string;
  readonly rightOverlapClass: string;
  readonly capsuleLiftClass: string;
} {
  const heroSize = Math.round(baseSize * 0.88);
  const flankerSize = Math.round(baseSize * 0.66);
  if (preset === "s") {
    return {
      heroSize,
      flankerSize,
      leftOverlapClass: "-mr-1.5",
      rightOverlapClass: "-ml-1.5",
      capsuleLiftClass: "-mt-1",
    };
  }
  if (preset === "l") {
    return {
      heroSize,
      flankerSize,
      leftOverlapClass: "-mr-3",
      rightOverlapClass: "-ml-3",
      capsuleLiftClass: "-mt-1.5",
    };
  }
  return {
    heroSize,
    flankerSize,
    leftOverlapClass: "-mr-2",
    rightOverlapClass: "-ml-2",
    capsuleLiftClass: "-mt-1",
  };
}

export interface BotRoomFloatingStageProps {
  readonly detail: BotRoomDetail;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly rosterOpen: boolean;
  readonly activeComputerName?: string | null | undefined;
  readonly multiComputer?: boolean | undefined;
  readonly onToggleRoster: () => void;
}

/** Floating max-3 dynamic avatar ensemble + frosted room capsule; zero titlebar compression. */
export function BotRoomFloatingStage({
  detail,
  botById,
  rosterOpen,
  activeComputerName = null,
  multiComputer = false,
  onToggleRoster,
}: BotRoomFloatingStageProps) {
  const isZh = useIsZhLocale();
  const [stageSize] = useBotStageAvatarSize();
  const preset = presetForStageSize(stageSize);
  const dims = ensembleDimensions(preset, stageSize);

  const { room } = detail;
  const thinkingBotIds = room.runtime.active ? room.runtime.thinkingBotIds : [];
  const queuedBotIds = room.runtime.active ? room.runtime.queuedBotIds : [];
  const runningWorkBotIds = (detail.works ?? [])
    .filter((work) => work.status === "running")
    .map((work) => work.targetBotId);
  const recentSpeakerBotId = findRecentBotSpeakerId(detail);

  const selection = selectRoomStageMembers(room.members, {
    leadBotId: room.leadBotId,
    thinkingBotIds,
    runningWorkBotIds,
    queuedBotIds,
    recentSpeakerBotId,
  });

  const thinkingSet = new Set<string>(thinkingBotIds);
  const runningSet = new Set<string>(runningWorkBotIds);
  const hasLiveActivity = selection.activeBotIds.size > 0;

  const resolveState = (botId: TaskAgentId) =>
    thinkingSet.has(botId) ? "thinking" : runningSet.has(botId) ? "working" : "idle";

  const heroBot = selection.hero ? botById.get(selection.hero.botId) : undefined;
  const heroState = selection.hero ? resolveState(selection.hero.botId) : "idle";
  const heroActive = heroState !== "idle";
  const heroAccent = selection.hero
    ? heroActive
      ? "#38bdf8"
      : resolveMemberAccent(selection.hero.botId, heroBot)
    : "#38bdf8";

  const activeSpeakerNames = room.members
    .filter((m) => selection.activeBotIds.has(m.botId))
    .map((m) => m.name);

  const primaryTooltipText =
    activeSpeakerNames.length > 0
      ? zhEn(
          isZh,
          `${activeSpeakerNames.join("、")} 正在忙碌 · 群聊成员与设置`,
          `${activeSpeakerNames.join(", ")} active · Room members & settings`,
        )
      : room.paused
        ? zhEn(isZh, "群聊已静音 · 群聊成员与设置", "Room paused · Room members & settings")
        : zhEn(
            isZh,
            `${room.members.length} 位 Bot · 群聊成员与设置`,
            `${room.members.length} Bots · Room members & settings`,
          );

  const statusDotClass = hasLiveActivity
    ? "bg-sky-500 animate-pulse motion-reduce:animate-none"
    : room.paused
      ? "bg-amber-500"
      : null;

  const renderFlanker = (member: BotRoomMemberView, side: "left" | "right") => {
    const bot = botById.get(member.botId);
    const state = resolveState(member.botId);
    const isLive = state !== "idle";
    return (
      <span
        key={member.botId}
        data-testid={`bot-room-stage-flanker-${side}`}
        data-bot-room-stage-avatar={member.botId}
        className={cn(
          "relative z-10 inline-flex shrink-0 translate-y-0.5 items-center justify-center opacity-88 drop-shadow-[0_2px_6px_rgba(15,23,42,0.12)] transition-all duration-200 group-hover/room-stage:opacity-100",
          side === "left"
            ? cn(dims.leftOverlapClass, "group-hover/room-stage:-translate-x-1")
            : cn(dims.rightOverlapClass, "group-hover/room-stage:translate-x-1"),
        )}
        style={{ width: dims.flankerSize, height: dims.flankerSize }}
      >
        <BotAvatar
          botId={member.botId}
          appearance={bot?.appearance}
          size={dims.flankerSize}
          state={state}
          live={isLive}
        />
      </span>
    );
  };

  return (
    <section
      data-testid="bot-room-floating-stage"
      data-bot-stage-floating="true"
      data-bot-stage-size-preset={preset}
      data-bot-room-stage-visible-count={String(selection.visibleMembers.length)}
      data-bot-room-stage-hero={selection.hero?.botId ?? ""}
      aria-label={room.title}
      className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-2.5 select-none"
    >
      <div className="group/room-stage pointer-events-auto relative flex flex-col items-center [-webkit-app-region:no-drag]">
        <div
          aria-hidden
          data-bot-stage-ambient-mist="true"
          className="pointer-events-none absolute -inset-x-6 -top-2 bottom-2 rounded-full"
        />
        {selection.hero ? (
          <div className="relative flex items-center justify-center">
            {selection.leftFlanker ? renderFlanker(selection.leftFlanker, "left") : null}

            <span
              data-testid="bot-room-stage-hero"
              data-bot-room-stage-avatar={selection.hero.botId}
              className="relative z-20 inline-flex shrink-0 items-center justify-center drop-shadow-[0_4px_10px_rgba(15,23,42,0.14)]"
              style={{ width: dims.heroSize, height: dims.heroSize }}
            >
              {heroActive ? (
                <span
                  aria-hidden
                  style={{
                    background: `radial-gradient(circle, ${heroAccent}38 0%, ${heroAccent}14 48%, transparent 74%)`,
                  }}
                  className="pointer-events-none absolute -inset-2.5 animate-pulse rounded-full motion-reduce:animate-none"
                />
              ) : null}
              <BotAvatar
                botId={selection.hero.botId}
                appearance={heroBot?.appearance}
                size={dims.heroSize}
                state={heroState}
                live={heroActive}
                interactive
                brushable={dims.heroSize >= 56}
              />
            </span>

            {selection.rightFlanker ? renderFlanker(selection.rightFlanker, "right") : null}
          </div>
        ) : null}

        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                data-testid="bot-room-header-pill"
                data-frosted-capsule="true"
                data-active={rosterOpen ? "true" : undefined}
                aria-label={zhEn(isZh, "群聊成员与设置", "Room members & settings")}
                aria-pressed={rosterOpen}
                onClick={onToggleRoster}
                className={cn(
                  "group/capsule relative z-30 inline-flex max-w-52 cursor-pointer items-center gap-1 rounded-full py-[3px] pr-2 pl-2.5 text-[11.5px] leading-tight font-medium tracking-tight text-foreground/92 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selection.hero ? dims.capsuleLiftClass : undefined,
                )}
                dir={textDirection(room.title)}
              />
            }
          >
            {statusDotClass ? (
              <span
                aria-hidden
                data-testid="bot-room-stage-status-dot"
                className={cn("mr-0.5 size-1.5 shrink-0 rounded-full", statusDotClass)}
              />
            ) : null}
            <span className="truncate">{room.title}</span>
            <span className="ml-0.5 shrink-0 text-[10px] font-medium tabular-nums text-muted-foreground/75">
              {room.members.length}
            </span>
            <ChevronRightIcon
              aria-hidden
              data-testid="bot-room-capsule-chevron"
              strokeWidth={2.2}
              className={cn(
                "size-3 shrink-0 text-muted-foreground/65 transition-all duration-150 group-hover/capsule:text-foreground/85",
                rosterOpen
                  ? "rotate-180 text-foreground/80 group-hover/capsule:-translate-x-0.5"
                  : "group-hover/capsule:translate-x-0.5",
              )}
            />
          </TooltipTrigger>
          <TooltipPopup side="bottom">
            {multiComputer && activeComputerName ? (
              <span className="inline-flex items-center gap-1.5">
                <span>{primaryTooltipText}</span>
                <span aria-hidden className="opacity-50">
                  ·
                </span>
                <span className="text-muted-foreground">{activeComputerName}</span>
              </span>
            ) : (
              primaryTooltipText
            )}
          </TooltipPopup>
        </Tooltip>
      </div>
    </section>
  );
}
