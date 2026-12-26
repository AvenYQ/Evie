import type { Bot, BotRoomSummary, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import {
  CrownIcon,
  FileCode2Icon,
  FolderGit2Icon,
  LayersIcon,
  ListChecksIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  ShieldAlertIcon,
  SparklesIcon,
  Wand2Icon,
} from "lucide-react";

import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import {
  BOT_ROOM_STARTERS,
  resolveMemberAccent,
  type BotRoomStarterPrompt,
} from "./botRoomUtils.ts";

function StarterIcon({ kind }: { readonly kind: BotRoomStarterPrompt["icon"] }) {
  switch (kind) {
    case "review":
      return <LayersIcon aria-hidden className="size-3.5 text-primary" />;
    case "brainstorm":
      return <Wand2Icon aria-hidden className="size-3.5 text-primary" />;
    case "split":
      return <ListChecksIcon aria-hidden className="size-3.5 text-primary" />;
    case "audit":
      return <ShieldAlertIcon aria-hidden className="size-3.5 text-primary" />;
  }
}

/**
 * Centered GrokBot-inspired "Living Roundtable" shown inside an empty Bot Room.
 * Every member Bot stands on stage as an interactive 3D avatar that tracks the user's cursor;
 * clicking any Bot immediately targets `@Bot` in the composer, or pick a quick starter below.
 */
export function BotRoomEmptyRoundtable({
  room,
  botById,
  onSelectBot,
  onPickStarter,
}: {
  readonly room: BotRoomSummary;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly onSelectBot: (botId: TaskAgentId) => void;
  readonly onPickStarter: (prompt: string) => void;
}) {
  const isZh = useIsZhLocale();

  return (
    <div
      data-testid="bot-room-roundtable-stage"
      className="mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center gap-7 py-10 text-center"
    >
      {/* Interactive Bot Ensemble */}
      <div className="flex flex-wrap items-end justify-center gap-3.5">
        {room.members.map((member) => {
          const bot = botById.get(member.botId);
          const isLead = room.leadBotId === member.botId || member.role === "lead";
          const accent = resolveMemberAccent(member.botId, bot);
          return (
            <button
              key={member.botId}
              type="button"
              data-testid={`bot-room-stage-member-${member.botId}`}
              onClick={() => onSelectBot(member.botId)}
              className="group relative flex w-36 cursor-pointer flex-col items-center gap-2 rounded-2xl border border-border/55 bg-card/75 px-3 py-3.5 shadow-2xs outline-none transition-all duration-150 hover:-translate-y-0.5 hover:border-border hover:bg-card hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                aria-hidden
                className="pointer-events-none absolute top-3 size-14 rounded-full opacity-20 blur-md transition-opacity duration-150 group-hover:opacity-35"
                style={{ backgroundColor: accent }}
              />
              <span className="relative flex size-14 items-center justify-center">
                <BotAvatar
                  botId={member.botId}
                  appearance={bot?.appearance}
                  size={52}
                  state="idle"
                  interactive
                />
                {isLead ? (
                  <span
                    aria-label={zhEn(isZh, "群主持人", "Room Lead")}
                    className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full border border-border/70 bg-background text-amber-500 shadow-2xs"
                  >
                    <CrownIcon aria-hidden className="size-2.5" />
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate text-xs font-medium text-foreground">
                {member.name}
              </span>
              <span className="text-[10.5px] text-muted-foreground transition-colors group-hover:text-primary">
                {zhEn(isZh, "点击 @点名", "Click to @mention")}
              </span>
            </button>
          );
        })}
      </div>

      {/* Room Headline & Context Hint */}
      <div className="max-w-lg space-y-1.5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">{room.title}</h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {room.description.trim()
            ? room.description.trim()
            : zhEn(
                isZh,
                "发一条消息即可唤醒全员首轮并发独立作答；输入 @ 点名特定 Bot 接力，讨论中随时发新消息立即打断。",
                "Send a prompt to wake everyone in parallel, type @ to direct a specific Bot, or send again anytime to steer.",
              )}
        </p>
        {room.contextRefs.length > 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
            {room.contextRefs.map((ref) => (
              <span
                key={`${ref.kind}:${ref.id}`}
                className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/45 px-2.5 py-0.5 text-[11px] text-muted-foreground"
              >
                {ref.kind === "project" ? (
                  <FolderGit2Icon aria-hidden className="size-3 shrink-0" />
                ) : (
                  <FileCode2Icon aria-hidden className="size-3 shrink-0" />
                )}
                <span className="max-w-44 truncate">{ref.label}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* GrokBot-style Quick Starter Chips */}
      <div className="grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
        {BOT_ROOM_STARTERS.map((starter) => (
          <button
            key={starter.id}
            type="button"
            data-testid={`bot-room-starter-${starter.id}`}
            onClick={() => onPickStarter(isZh ? starter.promptZh : starter.promptEn)}
            className="group flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/60 bg-card/65 px-3.5 py-2.5 text-left outline-none transition-all duration-150 hover:border-border hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <StarterIcon kind={starter.icon} />
            </span>
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block text-xs font-medium text-foreground">
                {zhEn(isZh, starter.titleZh, starter.titleEn)}
              </span>
              <span className="block text-[11px] leading-snug text-muted-foreground">
                {zhEn(isZh, starter.subtitleZh, starter.subtitleEn)}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Full-page zero-rooms showcase showing this computer's real Bots ready to form a group chat.
 */
export function BotRoomsZeroState({
  bots,
  activeComputerName,
  multiComputer,
  onCreateCustom,
  onQuickStartAll,
}: {
  readonly bots: ReadonlyArray<Bot>;
  readonly activeComputerName: string | null;
  readonly multiComputer: boolean;
  readonly onCreateCustom: () => void;
  readonly onQuickStartAll?: (() => void) | undefined;
}) {
  const isZh = useIsZhLocale();
  const showcaseBots = bots.slice(0, 5);

  return (
    <div
      data-testid="bot-rooms-empty-state"
      className="flex max-w-lg flex-col items-center gap-5 text-center"
    >
      {showcaseBots.length > 0 ? (
        <div className="flex items-center justify-center -space-x-2">
          {showcaseBots.map((bot) => (
            <span
              key={bot.agent.id}
              className="inline-flex size-14 items-center justify-center rounded-full border border-border/60 bg-card shadow-sm ring-4 ring-background"
            >
              <BotAvatar
                botId={bot.agent.id}
                appearance={bot.appearance}
                size={46}
                state="idle"
                interactive
              />
            </span>
          ))}
        </div>
      ) : (
        <div className="flex size-14 items-center justify-center rounded-2xl border border-border/70 bg-muted/45 text-foreground/75">
          <MessagesSquareIcon className="size-6" aria-hidden />
        </div>
      )}

      <div className="space-y-1.5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {multiComputer && activeComputerName
            ? zhEn(
                isZh,
                `${activeComputerName} 还没有 Bot 群聊`,
                `No Bot Rooms on ${activeComputerName} yet`,
              )
            : zhEn(isZh, "组建你的多 Bot 讨论室", "Start a Multi-Bot Group Chat")}
        </h2>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {zhEn(
            isZh,
            "把不同专长的 Bot 拉进同一个群：首轮并发各抒己见，支持 @ 点名接力与针对某条回复追问，涉及代码改动时再由你一键确认派发。",
            "Bring specialized Bots into one room: parallel round-1 perspectives, @mention relay, targeted replies, and approval-gated task dispatch.",
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <Button size="sm" data-testid="bot-rooms-empty-create-btn" onClick={onCreateCustom}>
          <MessageSquarePlusIcon className="mr-1.5 size-3.5" aria-hidden />
          {multiComputer && activeComputerName
            ? zhEn(isZh, `在 ${activeComputerName} 上新建群聊`, `New Room on ${activeComputerName}`)
            : zhEn(isZh, "自选 Bot 新建群聊", "Create Bot Room")}
        </Button>
        {bots.length >= 2 && onQuickStartAll ? (
          <Button size="sm" variant="outline" onClick={onQuickStartAll}>
            <SparklesIcon className="mr-1.5 size-3.5" aria-hidden />
            {zhEn(
              isZh,
              `一键拉 ${Math.min(bots.length, 6)} 位 Bot 开聊`,
              `Quick-start with ${Math.min(bots.length, 6)} Bots`,
            )}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
