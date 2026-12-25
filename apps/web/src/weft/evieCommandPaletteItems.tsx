/* oxlint-disable t3code/no-untranslated-copy -- Evie feature bilingual EN/ZH command palette entries. */
import { useNavigate } from "@tanstack/react-router";
import { useLocale } from "gt-react";
import { FileTextIcon, KanbanIcon, MessagesSquareIcon } from "lucide-react";

import { type CommandPaletteActionItem, ITEM_ICON_CLASS } from "~/components/CommandPalette.logic";

export function useEvieExtraCommandPaletteItems(): CommandPaletteActionItem[] {
  const isZh = useLocale().toLowerCase().startsWith("zh");
  const navigate = useNavigate();

  return [
    {
      kind: "action",
      value: "action:evie-route:rooms",
      searchTerms: ["rooms", "bot rooms", "group chat", "群聊", "多bot"],
      title: isZh ? "打开 Bot 群聊 (Rooms)" : "Open Bot Rooms",
      icon: <MessagesSquareIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/$", params: { _splat: "rooms" } });
      },
    },
    {
      kind: "action",
      value: "action:evie-route:prompt-apps",
      searchTerms: ["prompt apps", "templates", "apps", "提示词应用", "模板"],
      title: isZh ? "打开提示词应用 (Prompt Apps)" : "Open Prompt Apps",
      icon: <FileTextIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/$", params: { _splat: "prompt-apps" } });
      },
    },
    {
      kind: "action",
      value: "action:evie-route:tasks-kanban",
      searchTerms: ["kanban", "tasks", "board", "gather", "看板", "任务"],
      title: isZh ? "打开任务看板 (Tasks Kanban)" : "Open Tasks Kanban Board",
      icon: <KanbanIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/$", params: { _splat: "tasks" } });
      },
    },
  ];
}
