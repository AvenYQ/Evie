import { TrimmedNonEmptyString, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  botMemoryContext,
  type Bot,
  type BotMemory,
  type BotMemoryAuditResult,
  type BotMemorySearchResult,
} from "@t3tools/tasks-contracts/v1";
import { useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Switch } from "../../../../apps/web/src/components/ui/switch.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { evieBotRpc } from "../rpc/evieTasksRpc.ts";

export function BotMemoryToolsBar(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly entries: ReadonlyArray<BotMemory>;
  readonly onProposalsChanged: () => void;
}) {
  const isZh = useIsZhLocale();
  const ctx = botMemoryContext(props.entries);
  const truncatedCount = Math.max(0, ctx.entries.length - ctx.selected.length);

  const [query, setQuery] = useState("");
  const [onlyOutOfContext, setOnlyOutOfContext] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<BotMemorySearchResult | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [auditResult, setAuditResult] = useState<BotMemoryAuditResult | null>(null);

  const runSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResult(null);
      return;
    }
    setSearching(true);
    try {
      const res = await evieBotRpc.searchMemory(props.environmentId, {
        agentId: props.bot.agent.id,
        query: TrimmedNonEmptyString.make(trimmed),
        onlyOutOfContext,
        limit: 15,
      });
      setSearchResult(res);
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "记忆检索失败", "Memory search failed"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSearching(false);
    }
  };

  const runAudit = async () => {
    setAuditing(true);
    try {
      const res = await evieBotRpc.auditMemory(props.environmentId, {
        agentId: props.bot.agent.id,
        proposeMerges: true,
      });
      setAuditResult(res);
      if (res.proposalsCreated > 0) {
        props.onProposalsChanged();
      }
      toastManager.add({
        type: "info",
        title:
          res.clusters.length === 0
            ? zhEn(isZh, "未发现高度重复的记忆条目", "No near-duplicate memories found")
            : zhEn(
                isZh,
                `发现 ${res.clusters.length} 组重复记忆，已生成 ${res.proposalsCreated} 条合并建议`,
                `Found ${res.clusters.length} duplicate cluster(s); created ${res.proposalsCreated} merge proposal(s)`,
              ),
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "记忆去重检查失败", "Memory audit failed"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setAuditing(false);
    }
  };

  return (
    <div data-testid="bot-memory-tools-bar" className="flex flex-col gap-2.5 text-[13px]">
      {truncatedCount > 0 ? (
        <div
          data-testid="bot-memory-truncation-banner"
          className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-300"
        >
          {zhEn(
            isZh,
            `有 ${truncatedCount} 条较早的记忆未自动带入，可在下方搜索查找`,
            `${truncatedCount} older memories aren't auto-loaded. Search below to find them.`,
          )}
        </div>
      ) : null}

      <div className="flex items-center gap-1.5">
        <Input
          size="compact"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void runSearch();
            }
          }}
          placeholder={zhEn(isZh, "搜索已保存的记忆…", "Search saved memories…")}
          className="flex-1 text-[13px] sm:text-[13px]"
        />
        <Button
          size="compact"
          variant="outline"
          disabled={searching}
          onClick={() => void runSearch()}
        >
          {searching ? zhEn(isZh, "搜索中", "Searching") : zhEn(isZh, "搜索", "Search")}
        </Button>
      </div>

      <div className="flex items-center justify-between gap-2">
        <label className="inline-flex min-w-0 cursor-pointer items-center gap-2 text-[11.5px] text-muted-foreground">
          <Switch
            size="sm"
            checked={onlyOutOfContext}
            onCheckedChange={setOnlyOutOfContext}
            aria-label={zhEn(isZh, "仅搜未载入", "Not auto-loaded only")}
          />
          <span className="truncate">{zhEn(isZh, "仅搜未载入", "Not auto-loaded only")}</span>
        </label>

        <button
          type="button"
          data-testid="bot-memory-audit-btn"
          disabled={auditing || props.entries.length < 2}
          onClick={() => void runAudit()}
          className="shrink-0 cursor-pointer text-[11.5px] text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-45"
        >
          {auditing
            ? zhEn(isZh, "检查中…", "Auditing…")
            : zhEn(isZh, "检查重复", "Audit duplicates")}
        </button>
      </div>

      {searchResult ? (
        <div className="space-y-1.5 border-t border-border/50 pt-2">
          <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
            <span>
              {zhEn(
                isZh,
                `命中 ${searchResult.hits.length} 条（共 ${searchResult.totalMemories} 条，未载入 ${searchResult.truncatedCount} 条）`,
                `${searchResult.hits.length} hit(s) across ${searchResult.totalMemories} memories (${searchResult.truncatedCount} truncated)`,
              )}
            </span>
            <button
              type="button"
              onClick={() => setSearchResult(null)}
              className="cursor-pointer underline hover:text-foreground"
            >
              {zhEn(isZh, "清除", "Clear")}
            </button>
          </div>
          {searchResult.hits.map((hit) => (
            <div
              key={hit.entry.id}
              className="rounded-lg border border-border/60 bg-background p-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                <span className="truncate font-mono">{hit.entry.id}</span>
                <span>
                  {hit.inContext
                    ? zhEn(isZh, "上下文中", "In context")
                    : zhEn(isZh, "未载入", "Truncated")}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[13px] leading-[1.45] text-foreground">
                {hit.entry.text}
              </p>
            </div>
          ))}
        </div>
      ) : null}

      {auditResult && auditResult.clusters.length > 0 ? (
        <p className="text-[11.5px] text-muted-foreground">
          {zhEn(
            isZh,
            `合并建议已加入上方「建议记忆」队列，需你确认后生效。`,
            `Merge suggestions were queued in Suggested Memories above for your approval.`,
          )}
        </p>
      ) : null}
    </div>
  );
}
