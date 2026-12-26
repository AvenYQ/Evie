import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EvieThreadResourcesResult } from "@t3tools/shared/evieAssistContracts";
import { useLocale } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FileCodeIcon,
  FileTextIcon,
  GlobeIcon,
  HistoryIcon,
  MessagesSquareIcon,
  PaperclipIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SendHorizontalIcon,
  ServerIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import ChatView from "../components/ChatView";
import { AssistantMessageMarkdown } from "../components/chat/AssistantMessageMarkdown";
import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { PoppedOutThreadState } from "../components/ThreadPopoutHost";
import { Button } from "../components/ui/button";
import { ComposerHandleContext } from "../composerHandleContext";
import type { SideChatParentPanel } from "../lib/sideChatPane";
import { cn, newMessageId } from "../lib/utils";
import { useServerConfigs, useThreadProjection } from "../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { primaryServerSettingsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useThreadPopout } from "../threadPopoutStore";
import type { Project } from "../types";
import { fetchThreadResources } from "./evieAssistClient";
import {
  resolveDedicatedAssistModelSelectionForEnvironment,
  resolveEffectiveTranslationLocale,
  useEvieAssistConfig,
} from "./evieAssistConfig";
import { useWeftMessages } from "./i18n";
import type { OverviewStageViewMode } from "./OverviewStagePane";
import { OverviewProviderIcon } from "./OverviewPriorityGlyph";
import type { SidebarSplitDevice } from "./sidebarDeviceSplit";
import { ensureThreadRecap, useThreadRecapStore } from "./threadRecapStore";
import { resolveDoneThreadTimestamp, resolveOverviewProvider } from "./workspaceOverview.logic";

const MAX_CACHED_RESOURCES = 128;
const threadResourcesCache = new Map<string, EvieThreadResourcesResult>();

function cacheThreadResources(key: string, value: EvieThreadResourcesResult): void {
  threadResourcesCache.set(key, value);
  if (threadResourcesCache.size > MAX_CACHED_RESOURCES) {
    const oldest = threadResourcesCache.keys().next().value;
    if (oldest !== undefined) threadResourcesCache.delete(oldest);
  }
}

export function resetDoneStageResourcesCacheForTests(): void {
  threadResourcesCache.clear();
}

function formatCompletedDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return "";
  }
}

function extractContextSnippets(projection: ReturnType<typeof useThreadProjection>): {
  readonly initialPrompt: string | null;
  readonly finalReply: string | null;
  readonly totalTurnMessages: number;
} {
  const items = projection?.projection?.turnItems;
  if (!items || items.length === 0) {
    return { initialPrompt: null, finalReply: null, totalTurnMessages: 0 };
  }
  let initialPrompt: string | null = null;
  let finalReply: string | null = null;
  let totalTurnMessages = 0;

  for (const entry of items) {
    if (entry.type === "user_message" && entry.text.trim()) {
      totalTurnMessages += 1;
      if (initialPrompt === null) {
        initialPrompt = entry.text.trim();
      }
    } else if (entry.type === "assistant_message" && entry.text.trim()) {
      totalTurnMessages += 1;
      finalReply = entry.text.trim();
    }
  }
  return { initialPrompt, finalReply, totalTurnMessages };
}

export interface DoneStageThreadEntry {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  readonly project: Project | null;
  readonly device: SidebarSplitDevice;
}

/**
 * Right-hand master-detail stage for Completed threads inside the unified Overview workbench.
 * Defaults to a scannable Summary Card (cached AI recap + thread outputs + context preview)
 * and toggles in-place to the real embedded `<ChatView>` without losing list position.
 */
export function OverviewDoneStagePane(props: {
  readonly entry: DoneStageThreadEntry;
  readonly stageMode: OverviewStageViewMode;
  readonly showDeviceName: boolean;
  readonly onStageModeChange: (mode: OverviewStageViewMode) => void;
  readonly onRestore: (entry: DoneStageThreadEntry) => void;
  readonly onOpenFull: (entry: DoneStageThreadEntry) => void;
  readonly onRevivedByFollowUp?: (entry: DoneStageThreadEntry) => void;
}) {
  const {
    entry,
    stageMode,
    showDeviceName,
    onStageModeChange,
    onRestore,
    onOpenFull,
    onRevivedByFollowUp,
  } = props;
  const t = useWeftMessages();
  const uiLocale = useLocale();
  const assistConfig = useEvieAssistConfig();
  const targetLocale = resolveEffectiveTranslationLocale(
    assistConfig.translationTargetLocale,
    uiLocale,
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const primarySettings = useAtomValue(primaryServerSettingsAtom);
  const providersByEnvironment = useEnvironmentProviders();
  const serverConfigs = useServerConfigs();

  const threadRef = scopeThreadRef(entry.thread.environmentId, entry.thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const projectionState = useThreadProjection(threadRef);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const recapStore = useThreadRecapStore();
  const cachedRecap = recapStore.byThreadKey[threadKey] ?? null;
  const recapLoading = recapStore.loadingKeys.has(threadKey);
  const recapError = recapStore.errorByKey[threadKey] ?? null;

  const [resourcesState, setResourcesState] = useState<{
    readonly key: string;
    readonly data: EvieThreadResourcesResult;
  } | null>(() => {
    const cached = threadResourcesCache.get(threadKey);
    return cached ? { key: threadKey, data: cached } : null;
  });
  const [followUpText, setFollowUpText] = useState("");
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const attemptedAutoKeyRef = useRef<string | null>(null);

  const envProviders = providersByEnvironment.get(entry.thread.environmentId);
  const envSettings =
    entry.thread.environmentId === primaryEnvironmentId
      ? primarySettings
      : serverConfigs.get(entry.thread.environmentId)?.settings;
  const recapModelSelection =
    resolveDedicatedAssistModelSelectionForEnvironment({
      config: assistConfig,
      purpose: "translate",
      environmentId: entry.thread.environmentId,
      serverSettings: envSettings,
      providers: envProviders,
    }) ??
    resolveDedicatedAssistModelSelectionForEnvironment({
      config: assistConfig,
      purpose: "triage",
      environmentId: entry.thread.environmentId,
      serverSettings: envSettings,
      providers: envProviders,
    });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Auto-loads persistent session recap once per selected completed thread when uncached.
  useEffect(() => {
    if (stageMode !== "card" || cachedRecap !== null || recapLoading) return;
    const autoKey = `${threadKey}:${targetLocale}`;
    if (attemptedAutoKeyRef.current === autoKey) return;
    attemptedAutoKeyRef.current = autoKey;
    void ensureThreadRecap({
      environmentId: entry.thread.environmentId,
      threadId: entry.thread.id,
      projectId: entry.thread.projectId,
      locale: targetLocale,
      modelSelection: recapModelSelection,
      silent: false,
    });
  }, [
    cachedRecap,
    entry.thread.environmentId,
    entry.thread.id,
    entry.thread.projectId,
    recapLoading,
    recapModelSelection,
    stageMode,
    targetLocale,
    threadKey,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetches thread outputs snapshot (files/URLs/attachments) when switching selected completed threads.
  useEffect(() => {
    if (stageMode !== "card" || threadResourcesCache.has(threadKey)) return;
    let active = true;
    void fetchThreadResources(entry.thread.environmentId, {
      threadId: entry.thread.id,
      projectId: entry.thread.projectId,
    })
      .then((res) => {
        if (!active) return;
        cacheThreadResources(threadKey, res);
        setResourcesState({ key: threadKey, data: res });
      })
      .catch(() => {
        if (!active) return;
        setResourcesState({
          key: threadKey,
          data: { files: [], urls: [], attachments: [] },
        });
      });
    return () => {
      active = false;
    };
  }, [entry.thread.environmentId, entry.thread.id, entry.thread.projectId, stageMode, threadKey]);

  const resources =
    threadResourcesCache.get(threadKey) ??
    (resourcesState?.key === threadKey ? resourcesState.data : null);
  const modifiedFiles = resources?.files ?? [];
  const localUrls = (resources?.urls ?? []).filter((item) => item.kind === "local");
  const webSources = (resources?.urls ?? []).filter((item) => item.kind === "web");
  const attachments = resources?.attachments ?? [];
  const hasOutputs =
    modifiedFiles.length + localUrls.length + webSources.length + attachments.length > 0;

  const { initialPrompt, finalReply, totalTurnMessages } = extractContextSnippets(projectionState);

  const projectLabel = entry.project
    ? entry.project.isScratch
      ? t.overviewScratchProject
      : entry.project.title
    : t.overviewScratchProject;
  const provider = resolveOverviewProvider(entry.thread, t.overviewOtherProvider);
  const modelLabel = entry.thread.modelSelection?.model ?? null;
  const branchLabel = entry.thread.branch;
  const completedDateText = formatCompletedDateTime(resolveDoneThreadTimestamp(entry.thread));

  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: () => onOpenFull(entry),
    runShellCommand: () => onOpenFull(entry),
  };

  const handleRegenerateRecap = () => {
    attemptedAutoKeyRef.current = `${threadKey}:${targetLocale}`;
    void ensureThreadRecap({
      environmentId: entry.thread.environmentId,
      threadId: entry.thread.id,
      projectId: entry.thread.projectId,
      locale: targetLocale,
      modelSelection: recapModelSelection,
      force: true,
      silent: false,
    });
  };

  const handleFollowUpSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = followUpText.trim();
    if (!trimmed || !canOperate || sendingFollowUp) return;
    setSendingFollowUp(true);
    setFollowUpError(null);
    try {
      onRestore(entry);
      const result = await startTurn({
        environmentId: entry.thread.environmentId,
        input: {
          threadId: entry.thread.id,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: trimmed,
            attachments: [],
          },
          ...(entry.thread.modelSelection ? { modelSelection: entry.thread.modelSelection } : {}),
          runtimeMode: entry.thread.runtimeMode,
          interactionMode: entry.thread.interactionMode,
          createdAt: new Date().toISOString(),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        setFollowUpError(t.doneSummaryNoModelHint);
        return;
      }
      setFollowUpText("");
      onRevivedByFollowUp?.(entry);
    } finally {
      setSendingFollowUp(false);
    }
  };

  return (
    <section
      data-testid="overview-done-stage-pane"
      data-weft-overview-stage=""
      aria-label={entry.thread.title}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div
        data-testid="overview-stage-header"
        data-weft-overview-stage-header=""
        className="flex shrink-0 items-center justify-between gap-3 border-b border-border/55 px-5 py-2.5"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2Icon className="size-3.5 shrink-0 text-success/80" aria-hidden />
            <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">
              {entry.thread.title}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <OverviewProviderIcon
                providerId={provider.id}
                label={provider.label}
                className="scale-85"
              />
              <span>{projectLabel}</span>
            </span>
            {showDeviceName ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="inline-flex items-center gap-1">
                  <EnvironmentMachineIcon
                    kind={entry.device.machine}
                    className="size-3 opacity-70"
                  />
                  {entry.device.label}
                </span>
              </>
            ) : null}
            {branchLabel ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="font-mono text-2xs">{branchLabel}</span>
              </>
            ) : null}
            {modelLabel ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span>{modelLabel}</span>
              </>
            ) : null}
            {completedDateText ? (
              <>
                <span aria-hidden className="opacity-35">
                  ·
                </span>
                <span className="tabular-nums">{completedDateText}</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div
            role="tablist"
            aria-label={t.doneStageModeSummary}
            className="flex items-center gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={stageMode === "card"}
              data-testid="overview-done-mode-summary"
              onClick={() => onStageModeChange("card")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-2xs transition-colors",
                stageMode === "card"
                  ? "bg-card font-medium text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <FileTextIcon className="size-3" aria-hidden />
              <span>{t.doneStageModeSummary}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stageMode === "chat"}
              data-testid="overview-done-mode-chat"
              onClick={() => onStageModeChange("chat")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-2xs transition-colors",
                stageMode === "chat"
                  ? "bg-card font-medium text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <MessagesSquareIcon className="size-3" aria-hidden />
              <span>{t.overviewStageModeChat}</span>
            </button>
          </div>

          {canOperate ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-testid="overview-done-stage-restore"
              onClick={() => onRestore(entry)}
            >
              <RotateCcwIcon className="size-3" aria-hidden />
              {t.doneRestoreAction}
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-testid="overview-done-stage-open-full"
            onClick={() => onOpenFull(entry)}
          >
            {t.overviewActionOpenFull}
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {poppedOut ? (
          <PoppedOutThreadState threadRef={threadRef} />
        ) : stageMode === "chat" ? (
          <ComposerHandleContext value={null}>
            <ChatView
              key={entry.key}
              environmentId={entry.thread.environmentId}
              threadId={entry.thread.id}
              routeKind="server"
              embedded={panel}
            />
          </ComposerHandleContext>
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 pb-24 scrollbar-gutter-both sm:px-7">
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
                {/* 1. Persistent AI Session Summary Card */}
                <article
                  data-testid="done-summary-card"
                  data-weft-decision-card=""
                  className="flex flex-col gap-3 rounded-2xl border border-border/75 bg-card/85 p-5 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <HistoryIcon className="size-4 text-foreground/75" aria-hidden />
                      <h3 className="text-xs font-semibold tracking-tight text-foreground">
                        {t.doneSummaryTitle}
                      </h3>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      data-testid="done-summary-regenerate"
                      disabled={recapLoading}
                      onClick={handleRegenerateRecap}
                    >
                      <RefreshCwIcon
                        className={cn("size-3", recapLoading && "animate-spin")}
                        aria-hidden
                      />
                      <span>{cachedRecap ? t.doneSummaryRefresh : t.doneSummaryGenerate}</span>
                    </Button>
                  </div>

                  {recapLoading && !cachedRecap ? (
                    <div
                      data-testid="done-summary-loading"
                      className="flex flex-col gap-2 py-1 text-xs text-muted-foreground"
                    >
                      <p>{t.doneSummaryLoading}</p>
                      <div className="h-3 w-3/4 rounded bg-foreground/[0.06]" />
                      <div className="h-3 w-1/2 rounded bg-foreground/[0.05]" />
                    </div>
                  ) : cachedRecap ? (
                    <div data-testid="done-summary-body" className="flex flex-col gap-2.5">
                      {cachedRecap.summary ? (
                        <p className="text-sm leading-relaxed font-medium text-foreground">
                          {cachedRecap.summary}
                        </p>
                      ) : null}
                      {cachedRecap.bullets.length > 0 ? (
                        <ul className="space-y-1.5 pl-4 text-xs leading-relaxed text-foreground/85 list-disc">
                          {cachedRecap.bullets.map((bullet) => (
                            <li key={bullet}>{bullet}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : recapError ? (
                    <p data-testid="done-summary-error" className="text-xs text-muted-foreground">
                      {finalReply ? t.doneSummaryNoModelHint : recapError}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">{t.doneSummaryEmpty}</p>
                  )}
                </article>

                {/* 2. Thread Outputs Snapshot (Files, URLs, Attachments) */}
                {hasOutputs ? (
                  <section
                    data-testid="done-outputs-card"
                    data-weft-decision-card=""
                    className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card/75 p-4"
                  >
                    <h3 className="text-xs font-semibold tracking-tight text-foreground">
                      {t.doneOutputsTitle}
                    </h3>

                    {modifiedFiles.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
                          <FileCodeIcon className="size-3.5" aria-hidden />
                          <span>
                            {t.resourcesModifiedFiles} ({modifiedFiles.length})
                          </span>
                        </div>
                        <ul className="space-y-1">
                          {modifiedFiles.slice(0, 12).map((file) => (
                            <li
                              key={file.path}
                              className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/55 px-2.5 py-1.5 text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenFull(entry)}
                                className="min-w-0 flex-1 cursor-pointer truncate text-left font-mono text-2xs text-foreground hover:underline"
                              >
                                {file.path}
                              </button>
                              {file.additions !== undefined || file.deletions !== undefined ? (
                                <span className="shrink-0 font-mono text-3xs tabular-nums">
                                  {file.additions ? (
                                    <span className="text-success">+{file.additions}</span>
                                  ) : null}
                                  {file.additions && file.deletions ? " " : null}
                                  {file.deletions ? (
                                    <span className="text-destructive">-{file.deletions}</span>
                                  ) : null}
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {localUrls.length > 0 || webSources.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {localUrls.map((item) => (
                          <a
                            key={item.url}
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1 text-2xs text-foreground hover:bg-foreground/[0.05]"
                          >
                            <ServerIcon
                              className="size-3 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                            <span className="truncate font-mono">{item.label ?? item.url}</span>
                            <ExternalLinkIcon className="size-2.5 shrink-0 opacity-60" />
                          </a>
                        ))}
                        {webSources.slice(0, 8).map((item) => (
                          <a
                            key={item.url}
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1 text-2xs text-foreground hover:bg-foreground/[0.05]"
                          >
                            <GlobeIcon
                              className="size-3 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                            <span className="truncate">{item.label ?? item.url}</span>
                            <ExternalLinkIcon className="size-2.5 shrink-0 opacity-60" />
                          </a>
                        ))}
                      </div>
                    ) : null}

                    {attachments.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {attachments.map((att) => (
                          <span
                            key={att.id}
                            className="inline-flex items-center gap-1 rounded-md border border-border/50 bg-background/50 px-2 py-0.5 text-2xs text-muted-foreground"
                          >
                            <PaperclipIcon className="size-3" aria-hidden />
                            <span className="max-w-48 truncate">{att.name}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {/* 3. Quick Context Preview (Initial Prompt + Final Conclusion) */}
                {initialPrompt || finalReply ? (
                  <section
                    data-testid="done-context-preview"
                    data-weft-decision-card=""
                    className="flex flex-col gap-3 rounded-2xl border border-border/65 bg-card/65 p-4"
                  >
                    {initialPrompt ? (
                      <div className="flex flex-col gap-1">
                        <span className="text-2xs font-medium text-muted-foreground">
                          {t.doneInitialPromptLabel}
                        </span>
                        <p className="line-clamp-3 rounded-lg bg-foreground/[0.035] px-3 py-2 text-xs leading-relaxed text-foreground/90">
                          {initialPrompt}
                        </p>
                      </div>
                    ) : null}

                    {finalReply ? (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-2xs font-medium text-muted-foreground">
                            {t.doneFinalReplyLabel}
                          </span>
                          {totalTurnMessages > 2 ? (
                            <span className="text-3xs tabular-nums text-muted-foreground/75">
                              {t.overviewCardEarlierMessages(totalTurnMessages)}
                            </span>
                          ) : null}
                        </div>
                        <div className="max-h-72 overflow-y-auto rounded-lg border border-border/45 bg-background/55 px-3.5 py-2.5 text-xs">
                          <AssistantMessageMarkdown
                            text={finalReply}
                            cwd={entry.project?.workspaceRoot}
                            threadRef={threadRef}
                          />
                        </div>
                      </div>
                    ) : null}

                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => onStageModeChange("chat")}
                      >
                        <MessagesSquareIcon className="size-3" aria-hidden />
                        <span>{t.overviewCardExpandFullChat}</span>
                      </Button>
                    </div>
                  </section>
                ) : null}
              </div>
            </div>

            {/* 4. Floating Follow-up / Restore Dock */}
            {canOperate ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
                <form
                  data-weft-decision-dock=""
                  onSubmit={(event) => void handleFollowUpSubmit(event)}
                  className="pointer-events-auto flex w-full max-w-2xl items-center gap-2 rounded-2xl border border-border/80 bg-card/95 px-3 py-2 shadow-lg backdrop-blur-md"
                >
                  <input
                    type="text"
                    value={followUpText}
                    onChange={(event) => setFollowUpText(event.target.value)}
                    placeholder={t.doneFollowUpPlaceholder}
                    disabled={sendingFollowUp}
                    data-testid="done-stage-followup-input"
                    className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                  />
                  {followUpError ? (
                    <span className="shrink-0 text-2xs text-destructive">{followUpError}</span>
                  ) : null}
                  <Button
                    type="submit"
                    size="xs"
                    variant="default"
                    disabled={sendingFollowUp || !followUpText.trim()}
                    data-testid="done-stage-followup-send"
                  >
                    <SendHorizontalIcon className="size-3" aria-hidden />
                    <span>{t.overviewActionSend}</span>
                  </Button>
                </form>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
