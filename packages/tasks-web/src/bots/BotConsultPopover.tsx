import { TrimmedNonEmptyString, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotConsultResult } from "@t3tools/tasks-contracts/v1";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { evieBotRpc } from "../rpc/evieTasksRpc.ts";

export function BotConsultPopover(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
}) {
  const isZh = useIsZhLocale();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BotConsultResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleAsk = async () => {
    const trimmed = question.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await evieBotRpc.consult(props.environmentId, {
        agentId: props.bot.agent.id,
        question: TrimmedNonEmptyString.make(trimmed),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : zhEn(isZh, "快问调用失败", "Consult failed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="xs"
              variant={open ? "secondary" : "ghost"}
              data-testid="bot-consult-trigger"
              onClick={() => setOpen((prev) => !prev)}
            >
              {zhEn(isZh, "快问", "Consult")}
            </Button>
          }
        />
        <TooltipPopup side="bottom">
          {zhEn(isZh, "单轮快速提问，不占用当前对话", "Quick one-shot question")}
        </TooltipPopup>
      </Tooltip>

      {open ? (
        <div
          data-testid="bot-consult-panel"
          className="absolute top-full right-0 z-40 mt-2 w-80 rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg"
        >
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="font-medium">
              {zhEn(isZh, `快问 ${props.bot.agent.name}`, `Consult ${props.bot.agent.name}`)}
            </span>
            <Button size="icon-xs" variant="ghost" onClick={() => setOpen(false)}>
              <XIcon className="size-3.5" aria-hidden />
            </Button>
          </div>
          <Textarea
            rows={3}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={zhEn(
              isZh,
              "快速问一个小问题，不会写入当前对话…",
              "Ask a quick question without cluttering this chat…",
            )}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleAsk();
              }
            }}
            className="text-xs"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[10.5px] text-muted-foreground">
              {zhEn(isZh, "按 Cmd/Ctrl+Enter 发送", "Press Cmd/Ctrl+Enter to send")}
            </span>
            <Button
              size="xs"
              disabled={loading || !question.trim()}
              onClick={() => void handleAsk()}
            >
              {loading ? zhEn(isZh, "思考中…", "Asking…") : zhEn(isZh, "提问", "Ask")}
            </Button>
          </div>

          {error ? <p className="mt-2 text-destructive">{error}</p> : null}

          {result ? (
            <div className="mt-3 space-y-2 rounded-lg border border-border/70 bg-muted/35 p-2.5">
              <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                <span className="truncate font-mono">{result.model}</span>
                <span>{result.durationMs}ms</span>
              </div>
              <p className="max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed text-foreground">
                {result.reply}
              </p>
              <div className="flex justify-end">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    void navigator.clipboard?.writeText(result.reply);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? zhEn(isZh, "已复制", "Copied") : zhEn(isZh, "复制回复", "Copy")}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
