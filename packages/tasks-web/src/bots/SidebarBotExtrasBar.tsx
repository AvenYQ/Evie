import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { MessagesSquareIcon, SparklesIcon } from "lucide-react";

import { useIsZhLocale, zhEn } from "../evieLocale.ts";

export function SidebarBotExtrasBar({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const isZh = useIsZhLocale();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (loc) => loc.pathname });
  const onRooms = pathname === "/rooms";
  const onPromptApps = pathname === "/prompt-apps";

  return (
    <div className="flex items-center gap-1 px-1">
      <button
        type="button"
        data-testid="sidebar-bot-rooms-entry"
        onClick={() =>
          void navigate({
            to: "/$",
            params: { _splat: "rooms" },
            search: { environment: environmentId } as never,
          })
        }
        className={`flex flex-1 cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors ${
          onRooms
            ? "border-sidebar-border bg-sidebar-accent font-medium text-sidebar-foreground"
            : "border-border/50 bg-sidebar-accent/35 text-sidebar-foreground/85 hover:bg-sidebar-accent"
        }`}
      >
        <MessagesSquareIcon className="size-3 shrink-0 opacity-75" aria-hidden />
        <span className="truncate">{zhEn(isZh, "群聊", "Rooms")}</span>
      </button>
      <button
        type="button"
        data-testid="sidebar-prompt-apps-entry"
        onClick={() =>
          void navigate({
            to: "/$",
            params: { _splat: "prompt-apps" },
            search: { environment: environmentId } as never,
          })
        }
        className={`flex flex-1 cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors ${
          onPromptApps
            ? "border-sidebar-border bg-sidebar-accent font-medium text-sidebar-foreground"
            : "border-border/50 bg-sidebar-accent/35 text-sidebar-foreground/85 hover:bg-sidebar-accent"
        }`}
      >
        <SparklesIcon className="size-3 shrink-0 opacity-75" aria-hidden />
        <span className="truncate">{zhEn(isZh, "模板", "Apps")}</span>
      </button>
    </div>
  );
}
