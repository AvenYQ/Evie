import type { Bot, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import { CheckIcon, CrownIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../../apps/web/src/components/ui/input.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";
import { BOT_ROOM_CREATE_PRESETS, resolveMemberAccent } from "./botRoomUtils.ts";

export interface BotRoomCreateStudioProps {
  readonly bots: ReadonlyArray<Bot>;
  readonly activeComputerName: string | null;
  readonly submitting: boolean;
  readonly onCancel: () => void;
  readonly onCreate: (input: {
    readonly title: string;
    readonly description: string;
    readonly memberBotIds: ReadonlyArray<TaskAgentId>;
    readonly moderatorWrapUp: boolean;
    readonly leadFirst: boolean;
  }) => Promise<void>;
}

/**
 * GrokBot-inspired Multi-Bot Room creation studio.
 * Supports 1-click scene presets, interactive 3D Bot picker cards with `#1 Lead` ordering,
 * and zero USD budget clutter.
 */
export function BotRoomCreateStudio({
  bots,
  activeComputerName,
  submitting,
  onCancel,
  onCreate,
}: BotRoomCreateStudioProps) {
  const isZh = useIsZhLocale();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [pickedBotIds, setPickedBotIds] = useState<TaskAgentId[]>([]);
  const [moderatorWrapUp, setModeratorWrapUp] = useState(false);
  const [leadFirst, setLeadFirst] = useState(true);

  const toggleBot = (botId: TaskAgentId) => {
    setPickedBotIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId],
    );
  };

  return (
    <div
      data-testid="bot-room-create-studio"
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-6 py-8"
    >
      <div className="mx-auto w-full max-w-2xl space-y-6 text-xs">
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {activeComputerName
              ? zhEn(
                  isZh,
                  `在 ${activeComputerName} 上新建多 Bot 群聊`,
                  `New Multi-Bot Room on ${activeComputerName}`,
                )
              : zhEn(isZh, "新建多 Bot 群聊", "Create Multi-Bot Room")}
          </h2>
          <p className="text-xs text-muted-foreground">
            {zhEn(
              isZh,
              "选 2–6 位不同专长的 Bot 组成讨论室，首位选中的 Bot 默认担任主持人。随时可以继续拉人或移除。",
              "Pick 2–6 specialized Bots for your room. The first selected Bot acts as Lead; you can add or remove members anytime.",
            )}
          </p>
        </div>

        {/* Scene Presets */}
        <div className="space-y-2">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <SparklesIcon className="size-3 text-primary" aria-hidden />
            {zhEn(isZh, "快速套用场景（可选）", "Quick templates (optional)")}
          </span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {BOT_ROOM_CREATE_PRESETS.map((preset) => {
              const presetTitle = zhEn(isZh, preset.titleZh, preset.titleEn);
              const active = title.trim() === presetTitle;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setTitle(presetTitle);
                    setDescription(zhEn(isZh, preset.descZh, preset.descEn));
                    setModeratorWrapUp(preset.moderatorWrapUp);
                  }}
                  className={cn(
                    "cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors",
                    active
                      ? "border-primary/45 bg-primary/8 text-foreground"
                      : "border-border/65 bg-card/65 text-foreground/90 hover:border-border hover:bg-accent/45",
                  )}
                >
                  <span className="block truncate font-medium">{presetTitle}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[10.5px] leading-snug text-muted-foreground">
                    {zhEn(isZh, preset.descZh, preset.descEn)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Title & Goal */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="font-medium text-foreground/85">
              {zhEn(isZh, "群名称（留空自动按成员命名）", "Room title (optional)")}
            </span>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={zhEn(isZh, "如：方案评审团、文档交付组", "e.g. Architecture Review")}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="font-medium text-foreground/85">
              {zhEn(isZh, "讨论目标 / 协作规则", "Topic / room guidelines")}
            </span>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={zhEn(isZh, "简短说明这个群要解决什么问题", "Optional shared goal")}
            />
          </label>
        </div>

        {/* Interactive Bot Member Picker */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground/90">
              {zhEn(
                isZh,
                `选择群成员 Bot（已选 ${pickedBotIds.length}）`,
                `Select member Bots (${pickedBotIds.length} selected)`,
              )}
            </span>
            {bots.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPickedBotIds(bots.slice(0, 6).map((b) => b.agent.id))}
                  className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {zhEn(isZh, "一键选前 6 位", "Select up to 6")}
                </button>
                {pickedBotIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setPickedBotIds([])}
                    className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {zhEn(isZh, "清空", "Clear")}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {bots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/75 bg-muted/25 p-5 text-center text-muted-foreground">
              {zhEn(
                isZh,
                "这台设备上还没有 Bot，请先在左侧栏创建至少一个 Bot。",
                "No Bots on this computer yet. Create at least one Bot in the sidebar first.",
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {bots.map((bot) => {
                const pickOrder = pickedBotIds.indexOf(bot.agent.id);
                const checked = pickOrder !== -1;
                const isLeadPick = pickOrder === 0;
                const accent = resolveMemberAccent(bot.agent.id, bot);
                const preview = bot.agent.config.instructions?.trim().split(/\r?\n/u)[0] ?? "";
                return (
                  <button
                    key={bot.agent.id}
                    type="button"
                    data-testid={`bot-room-pick-bot-${bot.agent.id}`}
                    onClick={() => toggleBot(bot.agent.id)}
                    className={cn(
                      "relative flex cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-all duration-150",
                      checked
                        ? "border-primary/45 bg-primary/[0.06] shadow-2xs"
                        : "border-border/65 bg-card/70 hover:border-border hover:bg-accent/40",
                    )}
                  >
                    <span className="relative shrink-0">
                      <BotAvatar
                        botId={bot.agent.id}
                        appearance={bot.appearance}
                        state="idle"
                        size={36}
                        interactive
                      />
                    </span>
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="truncate text-xs font-semibold"
                          style={checked ? { color: accent } : undefined}
                        >
                          {bot.agent.name}
                        </span>
                      </span>
                      {preview ? (
                        <span className="line-clamp-1 block text-[11px] text-muted-foreground">
                          {preview}
                        </span>
                      ) : null}
                    </span>
                    {checked ? (
                      <span
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                          isLeadPick
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-primary/15 text-primary",
                        )}
                      >
                        {isLeadPick ? (
                          <>
                            <CrownIcon className="size-2.5" aria-hidden />
                            {zhEn(isZh, "主持人", "Lead")}
                          </>
                        ) : (
                          <>
                            <CheckIcon className="size-2.5" aria-hidden />#{pickOrder + 1}
                          </>
                        )}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Routing & Wrap-Up Options */}
        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border/65 bg-card/65 px-3.5 py-3">
            <input
              type="checkbox"
              data-testid="bot-room-create-lead-first"
              checked={leadFirst}
              onChange={(e) => setLeadFirst(e.target.checked)}
              className="mt-0.5"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-foreground">
                {zhEn(
                  isZh,
                  "主持人单线统筹（推荐 · 省额度防刷屏）",
                  "Lead-first routing (Recommended · saves tokens)",
                )}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {zhEn(
                  isZh,
                  "未点名时默认只由主持人先接单拆解并按需 @ 专才，避免全员并发重复作答；随时可输入 @all 广播全员。",
                  "Messages without @mentions route to the Lead Bot first so teammates aren't woken unnecessarily; type @all anytime to broadcast.",
                )}
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border/65 bg-card/65 px-3.5 py-3">
            <input
              type="checkbox"
              checked={moderatorWrapUp}
              onChange={(e) => setModeratorWrapUp(e.target.checked)}
              className="mt-0.5"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-foreground">
                {zhEn(isZh, "开启主持人收尾总结", "Enable Moderator wrap-up")}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {zhEn(
                  isZh,
                  "当至少 2 位 Bot 发言完毕后，由第一位选中的主持人自动提炼共识与下一步行动。",
                  "After 2+ Bots speak, the Lead Bot automatically synthesizes agreements and next steps.",
                )}
              </span>
            </span>
          </label>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {zhEn(isZh, "取消", "Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={pickedBotIds.length === 0 || submitting}
            data-testid="bot-room-create-submit"
            onClick={() =>
              void onCreate({
                title: title.trim(),
                description: description.trim(),
                memberBotIds: pickedBotIds,
                moderatorWrapUp,
                leadFirst: pickedBotIds.length >= 2 && leadFirst,
              })
            }
          >
            {zhEn(isZh, "创建并进入群聊", "Create & Open Room")}
          </Button>
        </div>
      </div>
    </div>
  );
}
