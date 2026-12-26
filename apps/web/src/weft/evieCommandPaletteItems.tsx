/* oxlint-disable t3code/no-untranslated-copy -- Evie feature bilingual EN/ZH command palette entries. */
import { useNavigate } from "@tanstack/react-router";
import { useLocale } from "gt-react";
import {
  FilePlus2Icon,
  FileTextIcon,
  KanbanIcon,
  MessageSquarePlusIcon,
  MessagesSquareIcon,
} from "lucide-react";

import { type CommandPaletteActionItem, ITEM_ICON_CLASS } from "~/components/CommandPalette.logic";

export function useEvieExtraCommandPaletteItems(): CommandPaletteActionItem[] {
  const isZh = useLocale().toLowerCase().startsWith("zh");
  const navigate = useNavigate();

  return [
    {
      kind: "action",
      value: "action:evie-route:rooms-create",
      searchTerms: ["new room", "create room", "group chat", "新建群聊", "多bot", "群聊"],
      title: isZh ? "新建 Bot 群聊" : "New Bot Room",
      icon: <MessageSquarePlusIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: "/$",
          params: { _splat: "rooms" },
          search: { create: "1" } as never,
        });
      },
    },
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
      title: isZh ? "打开提示词模板 (Prompt Apps)" : "Open Prompt Apps",
      icon: <FileTextIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/$", params: { _splat: "prompt-apps" } });
      },
    },
    {
      kind: "action",
      value: "action:evie-route:prompt-apps-new",
      searchTerms: ["new template", "new prompt app", "新建模板", "创建模板", "提示词模板"],
      title: isZh ? "新建提示词模板 (Prompt App)" : "New Prompt App Template",
      icon: <FilePlus2Icon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({
          to: "/$",
          params: { _splat: "prompt-apps" },
          search: { new: "1" } as never,
        });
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
