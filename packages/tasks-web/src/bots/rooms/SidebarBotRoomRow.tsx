import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotRoomSummary } from "@t3tools/tasks-contracts/v1";
import {
  MessageSquarePlusIcon,
  MessagesSquareIcon,
  PauseIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";

import {
  MenuItem,
  MenuPopup,
  MenuSeparator,
} from "../../../../../apps/web/src/components/ui/menu.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../../apps/web/src/components/ui/tooltip.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import {
  SidebarRowContextMenu,
  SidebarRowContextMenuTrigger,
} from "../../../../../apps/web/src/sidebarThreadRow/SidebarRowContextMenu.ts";
import { textDirection } from "../../../../../apps/web/src/textDirection.ts";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import type { BotReorderItemBinding } from "../useBotLongPressReorder.ts";
import { BotRoomSidebarTile } from "./BotRoomAvatarCluster.tsx";

export function SidebarBotRoomRow({
  room,
  botById,
  active,
  pinned = false,
  reorder,
  onOpen,
  onTogglePin,
  onCreateRoom,
  onTogglePause,
  onArchive,
}: {
  readonly environmentId: EnvironmentId;
  readonly room: BotRoomSummary;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly active: boolean;
  readonly pinned?: boolean | undefined;
  readonly reorder?: BotReorderItemBinding | undefined;
  readonly onOpen: () => void;
  readonly onTogglePin?: (() => void) | undefined;
  readonly onCreateRoom: () => void;
  readonly onTogglePause: () => void;
  readonly onArchive: () => void;
}) {
  const isZh = useIsZhLocale();
  const isDiscussing = room.runtime.active;
  const activeWorkCount = room.runtime.activeWorkCount ?? 0;
  const isWorking = !isDiscussing && activeWorkCount > 0;

  const rowSurface = (
    <div
      role="button"
      tabIndex={0}
      data-testid="sidebar-bot-room-row"
      data-room-id={room.id}
      data-room-pinned={pinned ? "true" : "false"}
      aria-current={active ? "page" : undefined}
      aria-label={room.title}
      onClick={onOpen}
      onPointerDown={reorder?.onPointerDown}
      onKeyDown={(event) => {
        reorder?.onKeyDown(event);
        if (event.defaultPrevented) return;
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
      className={cn(
        "group/sidebar-row relative flex h-[34px] w-full cursor-pointer items-center gap-3 overflow-x-clip rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none select-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "bg-sidebar-row-active text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
          : "bg-transparent text-sidebar-foreground hover:bg-sidebar-row-hover",
      )}
    >
      <div className="relative flex size-[26px] shrink-0 items-center justify-center">
        <BotRoomSidebarTile
          members={room.members}
          botById={botById}
          thinkingBotIds={isDiscussing ? room.runtime.thinkingBotIds : []}
          size={26}
          active={active}
        />
      </div>

      <div className="flex h-6 min-w-0 flex-1 items-center gap-2">
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-start text-[13px] transition-colors",
            active
              ? "font-medium text-foreground"
              : "font-normal text-foreground/85 group-hover/sidebar-row:text-foreground",
          )}
          dir={textDirection(room.title)}
        >
          {room.title}
        </span>

        {isDiscussing ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-primary" />
            <span>{zhEn(isZh, "讨论中", "Live")}</span>
          </span>
        ) : isWorking ? (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary">
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-primary" />
            <span>
              {activeWorkCount > 1
                ? zhEn(isZh, `执行中 · ${activeWorkCount}`, `Working · ${activeWorkCount}`)
                : zhEn(isZh, "执行中", "Working")}
            </span>
          </span>
        ) : room.paused ? (
          <span className="ml-auto shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.25 text-[10px] font-medium text-amber-700 dark:text-amber-300">
            {zhEn(isZh, "静音", "Paused")}
          </span>
        ) : null}
      </div>
    </div>
  );

  return (
    <li
      ref={reorder?.ref}
      style={reorder?.style}
      data-bot-reorder-item=""
      data-bot-reorder-state={reorder?.visualState ?? "idle"}
      className="list-none"
    >
      <SidebarRowContextMenu>
        <SidebarRowContextMenuTrigger render={rowSurface} />
        <MenuPopup align="start" sideOffset={2}>
          {onTogglePin ? (
            <>
              <MenuItem data-testid="sidebar-bot-room-pin-action" onClick={onTogglePin}>
                {pinned ? <PinOffIcon /> : <PinIcon />}
                {pinned
                  ? zhEn(isZh, "取消置顶群聊", "Unpin room")
                  : zhEn(isZh, "置顶群聊", "Pin room to top")}
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <MenuItem onClick={onOpen}>
            <MessagesSquareIcon />
            {zhEn(isZh, "打开群聊", "Open room")}
          </MenuItem>
          <MenuItem onClick={onCreateRoom}>
            <MessageSquarePlusIcon />
            {zhEn(isZh, "新建群聊", "New room")}
          </MenuItem>
          <MenuItem onClick={onTogglePause}>
            {room.paused ? <PlayIcon /> : <PauseIcon />}
            {room.paused
              ? zhEn(isZh, "恢复群聊响应", "Resume room")
              : zhEn(isZh, "静音群聊", "Pause room")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={onArchive}>
            <Trash2Icon />
            {zhEn(isZh, "归档删除群聊", "Archive room")}
          </MenuItem>
        </MenuPopup>
      </SidebarRowContextMenu>
    </li>
  );
}

export function CompactBotRoomRailItem({
  room,
  botById,
  active,
  pinned = false,
  reorder,
  onOpen,
  onTogglePin,
  onCreateRoom,
  onTogglePause,
  onArchive,
}: {
  readonly room: BotRoomSummary;
  readonly botById: ReadonlyMap<string, Bot>;
  readonly active: boolean;
  readonly pinned?: boolean | undefined;
  readonly reorder?: BotReorderItemBinding | undefined;
  readonly onOpen: () => void;
  readonly onTogglePin?: (() => void) | undefined;
  readonly onCreateRoom: () => void;
  readonly onTogglePause: () => void;
  readonly onArchive: () => void;
}) {
  const isZh = useIsZhLocale();
  const isDiscussing = room.runtime.active;
  const isBusy = isDiscussing || (room.runtime.activeWorkCount ?? 0) > 0;

  const button = (
    <button
      type="button"
      data-testid={pinned ? "compact-bot-room-pinned-item" : "compact-bot-room-item"}
      data-room-id={room.id}
      data-room-pinned={pinned ? "true" : "false"}
      aria-current={active ? "page" : undefined}
      aria-label={room.title}
      onClick={onOpen}
      onPointerDown={reorder?.onPointerDown}
      onKeyDown={reorder?.onKeyDown}
      className={cn(
        "relative inline-flex cursor-pointer items-center justify-center outline-none transition-colors duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring",
        pinned ? "size-12 rounded-2xl" : "size-10 rounded-xl",
        active
          ? "bg-sidebar-row-active shadow-xs ring-1 ring-inset ring-sidebar-border/80"
          : "hover:bg-sidebar-row-hover/85",
      )}
    >
      <BotRoomSidebarTile
        members={room.members}
        botById={botById}
        thinkingBotIds={isDiscussing ? room.runtime.thinkingBotIds : []}
        size={pinned ? 34 : 28}
        active={active}
      />
      {isBusy ? (
        <span
          aria-hidden
          className="absolute right-1 bottom-1 size-2 animate-pulse rounded-full bg-primary ring-2 ring-sidebar"
        />
      ) : null}
    </button>
  );

  return (
    <div
      ref={reorder?.ref}
      style={reorder?.style}
      data-bot-reorder-item=""
      data-bot-reorder-state={reorder?.visualState ?? "idle"}
      className="shrink-0"
    >
      <SidebarRowContextMenu>
        <Tooltip>
          <TooltipTrigger render={<SidebarRowContextMenuTrigger render={button} />} />
          <TooltipPopup side="right" className="flex max-w-64 flex-col gap-0.5">
            <span className="font-medium">{room.title}</span>
            <span className="text-[11px] opacity-75">
              {room.members.map((m) => m.name).join(" · ")}
            </span>
          </TooltipPopup>
        </Tooltip>
        <MenuPopup align="start" sideOffset={2}>
          {onTogglePin ? (
            <>
              <MenuItem data-testid="sidebar-bot-room-pin-action" onClick={onTogglePin}>
                {pinned ? <PinOffIcon /> : <PinIcon />}
                {pinned
                  ? zhEn(isZh, "取消置顶群聊", "Unpin room")
                  : zhEn(isZh, "置顶群聊", "Pin room to top")}
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <MenuItem onClick={onOpen}>
            <MessagesSquareIcon />
            {zhEn(isZh, "打开群聊", "Open room")}
          </MenuItem>
          <MenuItem onClick={onCreateRoom}>
            <MessageSquarePlusIcon />
            {zhEn(isZh, "新建群聊", "New room")}
          </MenuItem>
          <MenuItem onClick={onTogglePause}>
            {room.paused ? <PlayIcon /> : <PauseIcon />}
            {room.paused
              ? zhEn(isZh, "恢复群聊响应", "Resume room")
              : zhEn(isZh, "静音群聊", "Pause room")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={onArchive}>
            <Trash2Icon />
            {zhEn(isZh, "归档删除群聊", "Archive room")}
          </MenuItem>
        </MenuPopup>
      </SidebarRowContextMenu>
    </div>
  );
}
