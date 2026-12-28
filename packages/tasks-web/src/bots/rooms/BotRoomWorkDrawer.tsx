import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  Bot,
  BotRoomWork,
  BotRoomWorkAction,
  BotRoomWorkGateReason,
} from "@t3tools/tasks-contracts/v1";
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  PlayIcon,
  RotateCcwIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "../../../../../apps/web/src/components/ChatMarkdown.tsx";
import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { Spinner } from "../../../../../apps/web/src/components/ui/spinner.tsx";
import { cn } from "../../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../avatar/BotAvatar.tsx";
import { useIsZhLocale, zhEn } from "../../evieLocale.ts";

export function formatWorkGateReason(
  reason: BotRoomWorkGateReason | null | undefined,
  isZh: boolean,
): string | null {
  if (!reason) return null;
  switch (reason) {
    case "policy_write_requires_approval":
      return zhEn(
        isZh,
        "你开启了「派活前先问我」，点开始就会马上干活。",
        "You turned on Ask before starting tasks. Click Start to run.",
      );
    case "driver_readonly_unsupported":
      return zhEn(
        isZh,
        "这项检查需要先点一下开始才能运行。",
        "Click Start below to begin this check.",
      );
    case "lineage_attempt_limit":
      return zhEn(
        isZh,
        "连续返修了 3 轮还没通过，先停下来等你拍板。",
        "Paused after 3 rework rounds so you can decide whether to continue.",
      );
  }
}

export function formatWorkStatusText(status: BotRoomWork["status"], isZh: boolean): string {
  switch (status) {
    case "awaiting_approval":
      return zhEn(isZh, "等你确认", "Needs OK");
    case "queued":
      return zhEn(isZh, "排队中", "Queued");
    case "running":
      return zhEn(isZh, "进行中", "Working");
    case "done":
      return zhEn(isZh, "已完成", "Done");
    case "blocked":
      return zhEn(isZh, "卡住了", "Needs You");
    case "failed":
      return zhEn(isZh, "没跑成功", "Failed");
    case "stopped":
      return zhEn(isZh, "已停止", "Stopped");
    case "dismissed":
      return zhEn(isZh, "已跳过", "Skipped");
  }
}

export interface BotRoomWorkDrawerProps {
  readonly environmentId: EnvironmentId;
  readonly work: BotRoomWork;
  readonly workerBot: Bot | undefined;
  readonly projectCwdById?: ReadonlyMap<ProjectId, string> | undefined;
  readonly onClose: () => void;
  readonly onActOnWork: (workId: BotRoomWork["id"], action: BotRoomWorkAction) => void;
  readonly onInspectThread?: ((threadId: ThreadId, work: BotRoomWork) => void) | undefined;
}

export function BotRoomWorkDrawer({
  environmentId,
  work,
  workerBot,
  projectCwdById,
  onClose,
  onActOnWork,
  onInspectThread,
}: BotRoomWorkDrawerProps) {
  const isZh = useIsZhLocale();
  const [briefExpanded, setBriefExpanded] = useState(!work.output);
  const gateText = formatWorkGateReason(work.gateReason, isZh);
  const statusLabel = formatWorkStatusText(work.status, isZh);
  const threadRef = work.threadId ? scopeThreadRef(environmentId, work.threadId) : undefined;
  const cwd = workerBot?.projectId ? projectCwdById?.get(workerBot.projectId) : undefined;
  const isLive = work.status === "running";
  const isQueued = work.status === "queued";
  const isAwaiting = work.status === "awaiting_approval";
  const isRetryable =
    work.status === "failed" ||
    work.status === "stopped" ||
    work.status === "dismissed" ||
    work.status === "blocked";

  return (
    <aside
      data-testid="bot-room-work-drawer"
      className="flex w-96 max-w-[44%] shrink-0 flex-col overflow-hidden border-l border-border/60 bg-sidebar/45 text-[13px] leading-[1.45] text-foreground antialiased"
    >
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/55 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <BotAvatar
            botId={work.targetBotId}
            appearance={workerBot?.appearance}
            size={22}
            state={isLive ? "working" : work.status === "done" ? "done" : "idle"}
            live={isLive}
          />
          <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-foreground">
            {work.targetBotName}
          </span>
          {work.attempt > 1 ? (
            <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11.5px] text-muted-foreground">
              {zhEn(isZh, `第 ${work.attempt} 轮`, `Round ${work.attempt}`)}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          aria-label={zhEn(isZh, "关闭任务详情", "Close task details")}
          onClick={onClose}
          className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon className="size-3.5" aria-hidden />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-4">
        <div className="space-y-1.5 px-1">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium",
                isLive
                  ? "bg-primary/14 text-primary"
                  : isQueued
                    ? "bg-muted text-muted-foreground"
                    : work.status === "done"
                      ? "bg-emerald-500/14 text-emerald-700 dark:text-emerald-300"
                      : isAwaiting || work.status === "blocked"
                        ? "bg-amber-500/14 text-amber-700 dark:text-amber-300"
                        : work.status === "failed"
                          ? "bg-destructive/14 text-destructive"
                          : "bg-muted text-muted-foreground",
              )}
            >
              {isLive ? (
                <Spinner size="xs" />
              ) : isQueued ? (
                <ClockIcon className="size-2.5" aria-hidden />
              ) : work.status === "done" ? (
                <CheckIcon className="size-2.5" aria-hidden />
              ) : isAwaiting || work.status === "blocked" || work.status === "failed" ? (
                <AlertCircleIcon className="size-2.5" aria-hidden />
              ) : null}
              <span>{statusLabel}</span>
            </span>
            {work.requestedByName ? (
              <span className="truncate text-[11.5px] text-muted-foreground">
                {zhEn(isZh, `${work.requestedByName} 安排`, `Assigned by ${work.requestedByName}`)}
              </span>
            ) : null}
          </div>
          <h3 className="text-[13px] font-semibold leading-[1.45] text-foreground">{work.title}</h3>
        </div>

        {gateText && isAwaiting ? (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-[11.5px] leading-relaxed text-amber-800 dark:text-amber-200">
            {gateText}
          </p>
        ) : null}

        {work.errorText && (work.status === "failed" || work.status === "blocked") ? (
          <p className="rounded-xl border border-destructive/30 bg-destructive/6 px-3 py-2 text-[11.5px] leading-relaxed text-foreground/90">
            {work.errorText}
          </p>
        ) : null}

        {work.output ? (
          <section className="space-y-1.5">
            <div className="px-1 text-[11.5px] font-medium text-muted-foreground">
              {zhEn(isZh, "完成结果", "Result")}
            </div>
            <div
              data-bot-room-compact-markdown=""
              className="rounded-xl border border-border/60 bg-background/80 p-3"
            >
              <ChatMarkdown
                text={work.output}
                cwd={cwd}
                threadRef={threadRef}
                isStreaming={false}
                lineBreaks
              />
            </div>
          </section>
        ) : work.summary ? (
          <section className="space-y-1.5">
            <div className="px-1 text-[11.5px] font-medium text-muted-foreground">
              {zhEn(isZh, "进展摘要", "Summary")}
            </div>
            <p className="rounded-xl border border-border/60 bg-background/80 p-3 text-[13px] leading-[1.5] text-foreground/90">
              {work.summary}
            </p>
          </section>
        ) : null}

        <section className="space-y-1.5">
          <button
            type="button"
            onClick={() => setBriefExpanded((v) => !v)}
            className="flex cursor-pointer items-center gap-1 px-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {briefExpanded ? (
              <ChevronDownIcon className="size-3.5" aria-hidden />
            ) : (
              <ChevronRightIcon className="size-3.5" aria-hidden />
            )}
            <span>{zhEn(isZh, "任务交代内容", "Task brief")}</span>
          </button>
          {briefExpanded ? (
            <div
              data-bot-room-compact-markdown=""
              className="rounded-xl border border-border/60 bg-background/70 p-3 text-muted-foreground"
            >
              <ChatMarkdown text={work.brief} cwd={cwd} isStreaming={false} lineBreaks />
            </div>
          ) : null}
        </section>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/55 px-4 py-2.5">
        <div>
          {work.threadId && onInspectThread ? (
            <Button
              size="xs"
              variant="ghost"
              data-testid="bot-room-work-drawer-inspect"
              onClick={() => onInspectThread(work.threadId!, work)}
            >
              <span>{zhEn(isZh, "查看执行过程", "Inspect run")}</span>
              <ArrowUpRightIcon className="ml-1 size-3" aria-hidden />
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {isAwaiting ? (
            <>
              <Button size="xs" variant="ghost" onClick={() => onActOnWork(work.id, "dismiss")}>
                {zhEn(isZh, "先不用", "Skip")}
              </Button>
              <Button
                size="xs"
                onClick={() =>
                  onActOnWork(
                    work.id,
                    work.gateReason === "lineage_attempt_limit" ? "continue_lineage" : "approve",
                  )
                }
              >
                <PlayIcon className="mr-1 size-3" aria-hidden />
                {work.gateReason === "lineage_attempt_limit"
                  ? zhEn(isZh, "继续一轮", "Continue")
                  : zhEn(isZh, "开始", "Start")}
              </Button>
            </>
          ) : null}
          {isLive || isQueued ? (
            <Button size="xs" variant="ghost" onClick={() => onActOnWork(work.id, "cancel")}>
              <SquareIcon className="mr-1 size-2.5" aria-hidden />
              {zhEn(isZh, "停止", "Stop")}
            </Button>
          ) : null}
          {isRetryable ? (
            <Button size="xs" variant="outline" onClick={() => onActOnWork(work.id, "retry")}>
              <RotateCcwIcon className="mr-1 size-3" aria-hidden />
              {zhEn(isZh, "重试", "Retry")}
            </Button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
