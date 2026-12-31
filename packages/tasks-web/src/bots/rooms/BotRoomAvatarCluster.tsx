import type { Bot, BotRoomMemberView, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import { MessagesSquareIcon } from "lucide-react";

import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";

export interface BotRoomAvatarClusterProps {
  readonly members: ReadonlyArray<BotRoomMemberView>;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly thinkingBotIds?: ReadonlyArray<TaskAgentId> | undefined;
  readonly size?: number | undefined;
  readonly maxVisible?: number | undefined;
  readonly interactive?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Horizontal overlapping avatar cluster for wide header pills and room cards.
 * Active speakers quietly animate (`live`) while idle clusters stay on zero-GPU static sprites.
 */
export function BotRoomAvatarCluster({
  members,
  botById,
  thinkingBotIds = [],
  size = 22,
  maxVisible = 3,
  interactive = false,
  className,
}: BotRoomAvatarClusterProps) {
  const thinkingSet = new Set<string>(thinkingBotIds);
  const visible = members.slice(0, maxVisible);
  const overflow = Math.max(0, members.length - visible.length);

  if (visible.length === 0) return null;

  return (
    <div className={cn("inline-flex shrink-0 items-center", className)}>
      <div className="flex items-center -space-x-2">
        {visible.map((member) => {
          const bot = botById.get(member.botId);
          const isThinking = thinkingSet.has(member.botId);
          return (
            <span
              key={member.botId}
              className={cn(
                "relative inline-flex items-center justify-center rounded-full bg-card ring-2 ring-background transition-transform duration-150",
                isThinking && "ring-primary/65",
              )}
              style={{ width: size + 6, height: size + 6 }}
            >
              <BotAvatar
                botId={member.botId}
                appearance={bot?.appearance}
                size={size}
                state={isThinking ? "thinking" : "idle"}
                live={isThinking}
                interactive={interactive}
              />
            </span>
          );
        })}
        {overflow > 0 ? (
          <span
            className="relative inline-flex items-center justify-center rounded-full bg-muted text-[10px] font-medium tabular-nums text-muted-foreground ring-2 ring-background"
            style={{ width: size + 6, height: size + 6 }}
          >
            +{overflow}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Strictly bounded `size × size` (default 26×26) iMessage / WeChat-style group collage tile so
 * sidebar group chat rows align pixel-for-pixel with single-Bot 26×26 avatar rows (zero `+1` overflow).
 */
export function BotRoomSidebarTile({
  members,
  botById,
  thinkingBotIds = [],
  size = 26,
  active = false,
  className,
}: {
  readonly members: ReadonlyArray<BotRoomMemberView>;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly thinkingBotIds?: ReadonlyArray<TaskAgentId> | undefined;
  readonly size?: number | undefined;
  readonly active?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const thinkingSet = new Set<string>(thinkingBotIds);
  const isDiscussing = thinkingSet.size > 0;
  const shown = members.slice(0, 4);

  const renderMember = (member: BotRoomMemberView, avatarSize: number) => {
    const bot = botById.get(member.botId);
    const isThinking = thinkingSet.has(member.botId);
    return (
      <BotAvatar
        botId={member.botId}
        appearance={bot?.appearance}
        size={avatarSize}
        state={isThinking ? "thinking" : "idle"}
        live={isThinking}
      />
    );
  };

  return (
    <span
      data-testid="bot-room-sidebar-tile"
      style={{ width: size, height: size }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[8px] border transition-colors",
        isDiscussing
          ? "border-primary/45 bg-primary/10"
          : active
            ? "border-sidebar-border/80 bg-card/85"
            : "border-sidebar-border/50 bg-sidebar-row-hover/65",
        className,
      )}
    >
      {shown.length === 0 ? (
        <MessagesSquareIcon
          aria-hidden
          className="size-3.5 text-sidebar-muted-foreground"
          strokeWidth={1.75}
        />
      ) : shown.length === 1 ? (
        renderMember(shown[0]!, Math.round(size * 0.72))
      ) : shown.length === 2 ? (
        <>
          <span className="absolute top-[2px] left-[2px] inline-flex">
            {renderMember(shown[0]!, Math.round(size * 0.48))}
          </span>
          <span className="absolute right-[2px] bottom-[2px] inline-flex">
            {renderMember(shown[1]!, Math.round(size * 0.48))}
          </span>
        </>
      ) : shown.length === 3 ? (
        <>
          <span className="absolute top-[1.5px] left-1/2 inline-flex -translate-x-1/2">
            {renderMember(shown[0]!, Math.round(size * 0.44))}
          </span>
          <span className="absolute bottom-[1.5px] left-[2px] inline-flex">
            {renderMember(shown[1]!, Math.round(size * 0.44))}
          </span>
          <span className="absolute right-[2px] bottom-[1.5px] inline-flex">
            {renderMember(shown[2]!, Math.round(size * 0.44))}
          </span>
        </>
      ) : (
        <span className="grid size-full grid-cols-2 grid-rows-2 place-items-center p-[1px]">
          {shown.map((member) => (
            <span
              key={member.botId}
              className="inline-flex min-h-0 min-w-0 items-center justify-center"
            >
              {renderMember(member, Math.max(8, Math.floor((size - 4) / 2)))}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
