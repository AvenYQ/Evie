import { useNavigate } from "@tanstack/react-router";
import { MessagesSquareIcon, SparklesIcon } from "lucide-react";

import { useIsZhLocale, zhEn } from "../evieLocale.ts";

export function SidebarBotExtrasBar() {
  const isZh = useIsZhLocale();
  const navigate = useNavigate();

  return (
    <div className="flex items-center gap-1 px-1">
      <button
        type="button"
        data-testid="sidebar-bot-rooms-entry"
        onClick={() => void navigate({ to: "/$", params: { _splat: "rooms" } })}
        className="flex flex-1 cursor-pointer items-center gap-1.5 rounded-md border border-border/50 bg-sidebar-accent/35 px-2 py-1 text-[11px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent"
      >
        <MessagesSquareIcon className="size-3 shrink-0 opacity-75" aria-hidden />
        <span className="truncate">{zhEn(isZh, "群聊", "Rooms")}</span>
      </button>
      <button
        type="button"
        data-testid="sidebar-prompt-apps-entry"
        onClick={() => void navigate({ to: "/$", params: { _splat: "prompt-apps" } })}
        className="flex flex-1 cursor-pointer items-center gap-1.5 rounded-md border border-border/50 bg-sidebar-accent/35 px-2 py-1 text-[11px] text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent"
      >
        <SparklesIcon className="size-3 shrink-0 opacity-75" aria-hidden />
        <span className="truncate">{zhEn(isZh, "模板", "Apps")}</span>
      </button>
    </div>
  );
}
