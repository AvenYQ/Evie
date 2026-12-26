import type { Bot, BotRoomMemberView, TaskAgentId } from "@t3tools/tasks-contracts/v1";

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
 * Overlapping multi-Bot avatar cluster styled after GrokBot / iMessage group chat icons.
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
