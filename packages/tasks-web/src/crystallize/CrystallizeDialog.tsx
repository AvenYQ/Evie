import {
  TrimmedNonEmptyString,
  type EnvironmentId,
  type MessageId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  CrystallizeCheckResult,
  CrystallizePayload,
  CrystallizeTargetKind,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { AlertCircleIcon, CheckCircle2Icon, SparklesIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { useBots } from "../bots/botData.tsx";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { evieCrystallizeRpc } from "../rpc/evieTasksRpc.ts";

export function CrystallizeDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly initialTitle?: string;
  readonly initialBody?: string;
  readonly initialQuote?: string;
  readonly threadId?: ThreadId | null;
  readonly messageId?: MessageId | null;
  readonly projectId?: ProjectId | null;
  readonly onClose: () => void;
}) {
  const isZh = useIsZhLocale();
  const { bots } = useBots(props.environmentId);

  const [kind, setKind] = useState<CrystallizeTargetKind>("bot_memory");
  const [title, setTitle] = useState(props.initialTitle ?? "");
  const [body, setBody] = useState(props.initialBody ?? "");
  const [reason, setReason] = useState("");
  const [quote, setQuote] = useState(props.initialQuote ?? "");
  const [botId, setBotId] = useState<TaskAgentId | null>(bots[0]?.agent.id ?? null);
  const [checkResult, setCheckResult] = useState<CrystallizeCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [committing, setCommitting] = useState(false);

  const buildPayload = (): CrystallizePayload | null => {
    const t = title.trim();
    const b = body.trim();
    const r = reason.trim();
    const q = quote.trim();
    if (!t || !b || !r || !q) return null;
    return {
      kind,
      title: TrimmedNonEmptyString.make(t),
      summary: TrimmedNonEmptyString.make(r.slice(0, 140)),
      body: TrimmedNonEmptyString.make(b),
      reason: TrimmedNonEmptyString.make(r),
      ...(props.projectId ? { projectId: props.projectId } : {}),
      ...(kind === "bot_memory" && botId ? { botId } : {}),
      sources: [
        {
          ...(props.threadId ? { threadId: props.threadId } : {}),
          ...(props.messageId ? { messageId: props.messageId } : {}),
          quote: TrimmedNonEmptyString.make(q),
        },
      ],
    };
  };

  const handleValidate = async () => {
    const payload = buildPayload();
    if (!payload) {
      setCheckResult({
        ok: false,
        verifiedSourceCount: 0,
        issues: [
          {
            field: "form",
            code: "missing_field",
            message: zhEn(
              isZh,
              "请完整填写标题、正文、长期保留理由及原文引用。",
              "Fill in title, content, reason, and source quote.",
            ),
          },
        ],
      });
      return;
    }
    setChecking(true);
    try {
      const res = await evieCrystallizeRpc.validate(props.environmentId, payload);
      setCheckResult(res);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "校验失败", "Validation failed"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setChecking(false);
    }
  };

  const handleCommit = async () => {
    const payload = buildPayload();
    if (!payload) return;
    setCommitting(true);
    try {
      const committed = await evieCrystallizeRpc.commit(props.environmentId, payload);
      toastManager.add({
        type: "success",
        title: zhEn(isZh, "沉淀成功", "Crystallized"),
        description: committed.summary,
      });
      props.onClose();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "提交失败", "Commit failed"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div
      data-testid="evie-crystallize-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-background text-xs shadow-xl">
        <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <SparklesIcon className="size-4" aria-hidden />
            {zhEn(isZh, "沉淀为可复用资产 (Crystallize)", "Crystallize Knowledge")}
          </span>
          <Button size="icon-xs" variant="ghost" onClick={props.onClose}>
            <XIcon className="size-4" aria-hidden />
          </Button>
        </div>

        <div className="space-y-3 overflow-y-auto p-4">
          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                ["bot_memory", zhEn(isZh, "Bot 记忆建议", "Bot Memory")],
                ["skill", zhEn(isZh, "Skill 规范", "Skill")],
                ["prompt_app", zhEn(isZh, "Prompt App", "Prompt App")],
                ["automation", zhEn(isZh, "例行任务", "Routine")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setKind(id);
                  setCheckResult(null);
                }}
                className={`cursor-pointer rounded-lg border px-2 py-1.5 text-center font-medium transition-colors ${
                  kind === id
                    ? "border-foreground/35 bg-accent text-foreground"
                    : "border-border/70 text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {kind === "bot_memory" ? (
            <label className="block space-y-1">
              <span className="text-muted-foreground">{zhEn(isZh, "目标 Bot", "Target Bot")}</span>
              <select
                value={botId ?? ""}
                onChange={(e) => setBotId(e.target.value ? (e.target.value as TaskAgentId) : null)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="">{zhEn(isZh, "选择 Bot", "Select a Bot")}</option>
                {bots.map((b) => (
                  <option key={b.agent.id} value={b.agent.id}>
                    {b.agent.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="block space-y-1">
            <span className="text-muted-foreground">{zhEn(isZh, "标题", "Title")}</span>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>

          <label className="block space-y-1">
            <span className="text-muted-foreground">{zhEn(isZh, "沉淀内容", "Content")}</span>
            <Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>

          <label className="block space-y-1">
            <span className="text-muted-foreground">
              {zhEn(isZh, "长期保留理由（为什么几周后仍有效）", "Why this stays durable")}
            </span>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={zhEn(
                isZh,
                "例如：项目架构硬约束 / 高频排错经验",
                "e.g. Durable repo invariant",
              )}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-muted-foreground">
              {zhEn(isZh, "原话引用（将校验来源）", "Source quote (verified)")}
            </span>
            <Textarea rows={2} value={quote} onChange={(e) => setQuote(e.target.value)} />
          </label>

          {checkResult ? (
            <div
              className={`rounded-lg border p-2.5 text-[11px] ${
                checkResult.ok
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              }`}
            >
              {checkResult.ok ? (
                <p className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2Icon className="size-3.5" aria-hidden />
                  {zhEn(
                    isZh,
                    `全部机械检查通过（已校验 ${checkResult.verifiedSourceCount} 条原话来源），可以提交。`,
                    `All checklist gates passed (${checkResult.verifiedSourceCount} verified quote). Ready to commit.`,
                  )}
                </p>
              ) : (
                <ul className="space-y-1">
                  {checkResult.issues.map((issue) => (
                    <li
                      key={`${issue.field}:${issue.code}:${issue.message}`}
                      className="flex items-start gap-1.5"
                    >
                      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border/60 px-4 py-3">
          <Button size="xs" variant="ghost" onClick={props.onClose}>
            {zhEn(isZh, "取消", "Cancel")}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={checking}
            onClick={() => void handleValidate()}
          >
            {checking ? zhEn(isZh, "检查中…", "Checking…") : zhEn(isZh, "运行校验清单", "Validate")}
          </Button>
          <Button
            size="xs"
            disabled={committing || !checkResult?.ok}
            data-testid="crystallize-commit-btn"
            onClick={() => void handleCommit()}
          >
            {committing ? zhEn(isZh, "提交中…", "Committing…") : zhEn(isZh, "确认沉淀", "Commit")}
          </Button>
        </div>
      </div>
    </div>
  );
}
