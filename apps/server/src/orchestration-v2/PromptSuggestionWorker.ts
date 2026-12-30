import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { isAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import type { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  idleCompactionOf,
  isDelegatedAppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ServerProvider,
} from "@t3tools/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  textGeneratorForSelection,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { limitTitleMessage } from "@t3tools/provider-core/server/threadTitleContext";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

const CLAUDE_DRIVER = "claudeAgent";
const CODEX_DRIVER = "codex";
const DEFAULT_CODEX_NATIVE_GRACE_PERIOD: Duration.Input = "6 seconds";
const DEFAULT_GENERATION_TIMEOUT: Duration.Input = "30 seconds";
const MAX_SEEN_COMPLETED_RUNS = 512;
const MAX_CONTEXT_MESSAGES = 8;
const MAX_CONTEXT_CHARS = 8_000;
const LATEST_ASSISTANT_BUDGET = 3_500;
const LATEST_USER_BUDGET = 1_500;
const EARLIER_MESSAGE_BUDGET = 1_000;

export interface PromptSuggestionWorkerOptions {
  readonly codexNativeGracePeriod?: Duration.Input;
  readonly generationTimeout?: Duration.Input;
}

export interface FormattedPromptSuggestionContext {
  readonly conversation: string;
  readonly targetUserMessage: OrchestrationV2ConversationMessage | undefined;
}

/**
 * Returns the thread's latest executed run (ignoring queued runs cancelled before they started).
 */
function latestExecutedRun(
  runs: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run | undefined {
  let latest: OrchestrationV2Run | undefined;
  for (const run of runs) {
    if (run.status === "cancelled" && run.startedAt === null) continue;
    if (latest === undefined || run.ordinal > latest.ordinal) {
      latest = run;
    }
  }
  return latest;
}

/**
 * True while `targetRunId` is still the thread's latest executed run.
 * Mirrors the web client's `offeredPromptSuggestion` semantics: queued runs cancelled before they
 * started (e.g. promoted to steer) do not supersede an executed run.
 */
export function isLatestExecutedRun(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "startedAt">>,
  targetRunId: RunId,
): boolean {
  const target = runs.find((run) => run.id === targetRunId);
  if (target === undefined || target.status !== "completed") {
    return false;
  }
  return !runs.some(
    (candidate) =>
      candidate.ordinal > target.ordinal &&
      !(candidate.status === "cancelled" && candidate.startedAt === null),
  );
}

/**
 * Accepting a suggestion inserts only text, so repeating a prompt that carried attachments would
 * resend it without those attachments.
 */
export function repeatsUserAttachmentPrompt(
  userMessage: Pick<OrchestrationV2ConversationMessage, "text" | "attachments"> | undefined,
  suggestion: string,
): boolean {
  if (userMessage === undefined || userMessage.attachments.length === 0) {
    return false;
  }
  const normalizedUser = isAttachmentOnlyBootstrapPrompt(userMessage.text)
    ? ""
    : userMessage.text.trim().toLowerCase();
  return normalizedUser.length > 0 && normalizedUser === suggestion.trim().toLowerCase();
}

function formatMessageContents(message: OrchestrationV2ConversationMessage): string {
  const rawText = isAttachmentOnlyBootstrapPrompt(message.text) ? "" : message.text;
  const text =
    message.role === "assistant" ? assistantCitationsToPlainText(rawText).trim() : rawText.trim();
  const attachmentNames = message.attachments.map((attachment) => attachment.name).join(", ");
  return [text, ...(attachmentNames ? [`[Attachments: ${attachmentNames}]`] : [])]
    .filter((part) => part.length > 0)
    .join("\n");
}

/**
 * Internal wakes/notices use `role: "user"` without a `user_message` turn item, so
 * `ProjectionStore` sorts them after real turns; drop them from conversation context.
 */
export function isInternalSystemUserMessage(message: OrchestrationV2ConversationMessage): boolean {
  if (message.role !== "user") {
    return false;
  }
  return (
    message.delegatedCompletion !== undefined ||
    message.notification !== undefined ||
    message.workflowScript === true ||
    idleCompactionOf(message) !== undefined ||
    (message.createdBy === "agent" && message.creationSource === "server")
  );
}

/**
 * Filter streaming/internal/rolled-back/idle-compaction turns, respect `/clear`, and sort
 * remaining user/assistant turns chronologically by run ordinal.
 */
export function selectChronologicalConversationMessages(input: {
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly runs?: ReadonlyArray<OrchestrationV2Run> | undefined;
  readonly maxRunOrdinal?: number | undefined;
}): ReadonlyArray<OrchestrationV2ConversationMessage> {
  const runs = input.runs ?? [];
  const hasRuns = runs.length > 0;

  const idleCompactionMessageIds = new Set<string>();
  for (const message of input.messages) {
    if (idleCompactionOf(message) !== undefined) {
      idleCompactionMessageIds.add(message.id);
    }
  }

  let freshContextStartOrdinal = 0;
  const runById = new Map<RunId, OrchestrationV2Run>();
  for (const run of runs) {
    if (run.status === "rolled_back" || idleCompactionMessageIds.has(run.userMessageId)) {
      continue;
    }
    runById.set(run.id, run);
    if (
      run.freshContext === true &&
      (input.maxRunOrdinal === undefined || run.ordinal <= input.maxRunOrdinal) &&
      run.ordinal > freshContextStartOrdinal
    ) {
      freshContextStartOrdinal = run.ordinal;
    }
  }

  return input.messages
    .flatMap((message, originalIndex) => {
      if (
        message.streaming ||
        (message.role !== "user" && message.role !== "assistant") ||
        isInternalSystemUserMessage(message)
      ) {
        return [];
      }
      if (message.runId == null) {
        if (freshContextStartOrdinal !== 0) {
          return [];
        }
        return [{ message, runOrdinal: 0, openingRank: 1, originalIndex }];
      }
      if (!hasRuns) {
        return [{ message, runOrdinal: 0, openingRank: 1, originalIndex }];
      }
      const run = runById.get(message.runId);
      if (run === undefined) {
        return [];
      }
      if (
        run.ordinal < freshContextStartOrdinal ||
        (input.maxRunOrdinal !== undefined && run.ordinal > input.maxRunOrdinal)
      ) {
        return [];
      }
      const openingRank = message.id === run.userMessageId ? 0 : 1;
      return [{ message, runOrdinal: run.ordinal, openingRank, originalIndex }];
    })
    .toSorted(
      (left, right) =>
        left.runOrdinal - right.runOrdinal ||
        left.openingRank - right.openingRank ||
        left.originalIndex - right.originalIndex,
    )
    .map((entry) => entry.message);
}

/**
 * Build a concise, chronologically ordered excerpt of recent conversation turns up through
 * `targetRunId`, respecting `/clear` (`freshContext`) boundaries.
 */
export function formatPromptSuggestionContext(input: {
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly targetRunId: RunId;
}): FormattedPromptSuggestionContext | null {
  const targetRun = input.runs.find((run) => run.id === input.targetRunId);
  if (targetRun === undefined || targetRun.status === "rolled_back") {
    return null;
  }

  const rawTargetUserMessage = input.messages.find(
    (message) => message.id === targetRun.userMessageId,
  );
  if (rawTargetUserMessage !== undefined && idleCompactionOf(rawTargetUserMessage) !== undefined) {
    return null;
  }

  const eligible = selectChronologicalConversationMessages({
    messages: input.messages,
    runs: input.runs,
    maxRunOrdinal: targetRun.ordinal,
  });

  const hasTargetAssistantReply = eligible.some(
    (message) =>
      message.role === "assistant" &&
      message.runId === input.targetRunId &&
      assistantCitationsToPlainText(message.text).trim().length > 0,
  );
  if (!hasTargetAssistantReply) {
    return null;
  }

  const recentSections = eligible
    .flatMap((message) => {
      const contents = formatMessageContents(message);
      if (contents.length === 0) return [];
      return [{ message, prefix: `${message.role.toUpperCase()}:\n`, contents }];
    })
    .slice(-MAX_CONTEXT_MESSAGES);

  if (recentSections.length === 0) {
    return null;
  }

  let seenLatestAssistant = false;
  let seenLatestUser = false;
  let remaining = MAX_CONTEXT_CHARS;
  const chosen: Array<string> = [];

  for (let index = recentSections.length - 1; index >= 0; index -= 1) {
    const section = recentSections[index];
    if (section === undefined) continue;
    let budget = EARLIER_MESSAGE_BUDGET;
    if (section.message.role === "assistant" && !seenLatestAssistant) {
      seenLatestAssistant = true;
      budget = LATEST_ASSISTANT_BUDGET;
    } else if (section.message.role === "user" && !seenLatestUser) {
      seenLatestUser = true;
      budget = LATEST_USER_BUDGET;
    }
    const available = Math.min(budget, remaining) - section.prefix.length - 2;
    if (available <= 0) break;
    const clipped = limitTitleMessage(section.contents, available);
    if (clipped.length === 0) continue;
    const entry = section.prefix + clipped;
    chosen.push(entry);
    remaining -= entry.length + 2;
  }

  if (chosen.length === 0) {
    return null;
  }

  const targetUserMessage = eligible.find((message) => message.id === targetRun.userMessageId);
  return {
    conversation: chosen.reverse().join("\n\n"),
    targetUserMessage,
  };
}

/**
 * Ordered, deduplicated text-generation candidates for prompt suggestions.
 * Skips primaries `TextGeneration` would silently reroute so a failing fallback is not retried twice.
 */
export function resolvePromptSuggestionCandidates(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId;
  readonly snapshots: ReadonlyArray<ServerProvider>;
  readonly now: number;
}): ReadonlyArray<ModelSelection> {
  const { settings, projectId, snapshots, now } = input;
  const primary = settings.textGenerationModelSelection;
  const candidates: Array<ModelSelection> = [];
  const excludedInstanceIds = new Set<ProviderInstanceId>();

  const configuredGenerator = textGeneratorForSelection(settings, primary.instanceId);
  if (configuredGenerator !== undefined) {
    if (configuredGenerator.enabled) {
      candidates.push(primary);
    }
    excludedInstanceIds.add(primary.instanceId);
  } else {
    const selected = snapshots.find((provider) => provider.instanceId === primary.instanceId);
    const primaryInstanceUnavailable =
      selected !== undefined &&
      (selected.enabled === false ||
        !resolveProjectProviderInstanceEnabled(settings, projectId, primary.instanceId) ||
        !isProviderAvailable(selected) ||
        !isProviderTextGenerationCapable(selected) ||
        (selected.status === "error" &&
          (!selected.installed || selected.auth.status === "unauthenticated")));
    const primaryModelUnavailable =
      selected !== undefined &&
      (selected.models.find((model) => model.slug === primary.model)?.supportsTextGeneration ===
        false ||
        exhaustedUsageWindow(selected, now, primary.model));

    if (!primaryInstanceUnavailable && !primaryModelUnavailable) {
      candidates.push(primary);
      excludedInstanceIds.add(primary.instanceId);
    } else if (primaryInstanceUnavailable) {
      excludedInstanceIds.add(primary.instanceId);
    }
  }

  const isEligibleFallback = (
    instanceId: ProviderInstanceId,
    _driver: ProviderDriverKind,
    model: string,
    allowSameAsPrimary: boolean,
  ): boolean => {
    if (excludedInstanceIds.has(instanceId)) {
      return false;
    }
    if (!allowSameAsPrimary && instanceId === primary.instanceId) {
      return false;
    }
    if (allowSameAsPrimary && instanceId === primary.instanceId && model === primary.model) {
      return false;
    }
    const provider = snapshots.find((candidate) => candidate.instanceId === instanceId);
    return (
      provider?.enabled === true &&
      resolveProjectProviderInstanceEnabled(settings, projectId, instanceId) &&
      provider.installed &&
      provider.auth.status !== "unauthenticated" &&
      provider.status !== "error" &&
      isProviderAvailable(provider) &&
      isProviderTextGenerationCapable(provider) &&
      provider.models.find((candidate) => candidate.slug === model)?.supportsTextGeneration !==
        false &&
      !exhaustedUsageWindow(provider, now, model)
    );
  };

  while (true) {
    const next = fallbackTextGenerationModelSelection(
      settings.providerInstances,
      (instanceId, driver, model) => isEligibleFallback(instanceId, driver, model, false),
      { defaultModelSelection: settings.defaultModelSelection },
    );
    if (next === null) {
      break;
    }
    excludedInstanceIds.add(next.instanceId);
    candidates.push(next);
  }

  if (!excludedInstanceIds.has(primary.instanceId)) {
    const sameInstanceFallback = fallbackTextGenerationModelSelection(
      settings.providerInstances,
      (instanceId, driver, model) => isEligibleFallback(instanceId, driver, model, true),
      { defaultModelSelection: settings.defaultModelSelection },
    );
    if (sameInstanceFallback !== null) {
      candidates.push(sameInstanceFallback);
    }
  }

  return candidates;
}

export const layerWithOptions = (options: PromptSuggestionWorkerOptions = {}) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const projects = yield* ProjectStore.ProjectStoreV2;
      const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
      const serverSettings = yield* ServerSettingsService.ServerSettingsService;
      const textGeneration = yield* TextGeneration.TextGeneration;
      const fileSystem = yield* FileSystem.FileSystem;

      const codexNativeGracePeriod =
        options.codexNativeGracePeriod ?? DEFAULT_CODEX_NATIVE_GRACE_PERIOD;
      const generationTimeout = options.generationTimeout ?? DEFAULT_GENERATION_TIMEOUT;
      const workers = yield* FiberMap.make<ThreadId>();
      const seenCompletedRuns = new Set<RunId>();

      const recordCompletedRun = (runId: RunId): boolean => {
        if (seenCompletedRuns.has(runId)) {
          return false;
        }
        seenCompletedRuns.add(runId);
        if (seenCompletedRuns.size > MAX_SEEN_COMPLETED_RUNS) {
          const oldest = seenCompletedRuns.values().next().value;
          if (oldest !== undefined) {
            seenCompletedRuns.delete(oldest);
          }
        }
        return true;
      };

      const resolveRunDriver = Effect.fn("PromptSuggestionWorker.resolveRunDriver")(function* (
        run: OrchestrationV2Run,
        providerThreads: ReadonlyArray<{
          readonly id: OrchestrationV2Run["providerThreadId"];
          readonly driver: ProviderDriverKind;
        }>,
      ) {
        const fromThread =
          run.providerThreadId === null
            ? undefined
            : providerThreads.find((candidate) => candidate.id === run.providerThreadId)?.driver;
        if (fromThread !== undefined) {
          return fromThread;
        }
        const instance = yield* providerInstances.getInstance(run.providerInstanceId);
        return instance?.driverKind;
      });

      const resolveCandidateModelSelections = Effect.fn(
        "PromptSuggestionWorker.resolveCandidateModelSelections",
      )(function* (settings: ServerSettings, projectId: ProjectId) {
        const instances = yield* providerInstances.listInstances;
        const snapshots = yield* Effect.forEach(
          instances,
          (instance) => instance.snapshot.getSnapshot,
        );
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        return resolvePromptSuggestionCandidates({
          settings,
          projectId,
          snapshots,
          now,
        });
      });

      const runSuggestionGeneration = Effect.fn("PromptSuggestionWorker.runSuggestionGeneration")(
        function* (input: {
          readonly cwd: string;
          readonly conversation: string;
          readonly projectId: ProjectId;
          readonly settings: ServerSettings;
        }) {
          const candidates = yield* resolveCandidateModelSelections(
            input.settings,
            input.projectId,
          );
          if (candidates.length === 0) {
            return null;
          }
          const attempt = (modelSelection: ModelSelection) =>
            textGeneration
              .generatePromptSuggestion({
                cwd: input.cwd,
                conversation: input.conversation,
                modelSelection,
                projectId: input.projectId,
              })
              .pipe(
                Effect.timeoutOption(generationTimeout),
                Effect.flatMap(
                  Option.match({
                    onNone: () => Effect.fail("timeout" as const),
                    onSome: (result) => Effect.succeed(result.suggestion),
                  }),
                ),
              );

          for (let index = 0; index < candidates.length; index += 1) {
            const candidate = candidates[index];
            if (candidate === undefined) continue;
            const outcome = yield* attempt(candidate).pipe(
              Effect.map((suggestion) => ({ ok: true as const, suggestion })),
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) =>
                  Effect.logDebug(
                    index === 0
                      ? "orchestration-v2.prompt-suggestion-primary-failed"
                      : "orchestration-v2.prompt-suggestion-fallback-provider-failed",
                    {
                      instanceId: candidate.instanceId,
                      model: candidate.model,
                      attemptIndex: index,
                      cause,
                    },
                  ).pipe(Effect.as({ ok: false as const })),
              ),
            );
            if (outcome.ok) {
              return outcome.suggestion;
            }
          }
          return null;
        },
      );

      const handleCompletedRun = Effect.fn("PromptSuggestionWorker.handleCompletedRun")(
        function* (
          threadId: ThreadId,
          run: OrchestrationV2Run,
          options?: { readonly isBackfill?: boolean },
        ) {
          const initialSettings = yield* serverSettings.getSettings.pipe(
            Effect.orElseSucceed(() => null),
          );
          if (initialSettings === null || !initialSettings.promptSuggestionsEnabled) {
            return;
          }

          const projection = yield* projections.getThreadRecords(
            threadId,
            ["messages", "runs", "providerThreads"],
            { messageRoles: ["user", "assistant"] },
          );
          const thread = projection.thread;
          if (
            thread.deletedAt !== null ||
            thread.archivedAt !== null ||
            thread.sidebarHidden === true ||
            isDelegatedAppThread(thread) ||
            thread.lineage.relationshipToParent === "subagent" ||
            !isLatestExecutedRun(projection.runs, run.id)
          ) {
            return;
          }

          const driver = yield* resolveRunDriver(run, projection.providerThreads);
          if (driver === CLAUDE_DRIVER && options?.isBackfill !== true) {
            // Claude Agent SDK emits native prompt suggestions directly on live turns.
            return;
          }

          let activeSettings = initialSettings;
          let activeProjection = projection;

          if (driver === CODEX_DRIVER && options?.isBackfill !== true) {
            const nativeOutcome = yield* providerSessions
              .awaitNativePromptSuggestion({ threadId, runId: run.id })
              .pipe(Effect.timeoutOption(codexNativeGracePeriod));
            if (Option.isSome(nativeOutcome) && nativeOutcome.value === "published") {
              return;
            }
            const refreshedSettings = yield* serverSettings.getSettings.pipe(
              Effect.orElseSucceed(() => null),
            );
            if (refreshedSettings === null || !refreshedSettings.promptSuggestionsEnabled) {
              return;
            }
            activeSettings = refreshedSettings;
            activeProjection = yield* projections.getThreadRecords(
              threadId,
              ["messages", "runs", "providerThreads"],
              { messageRoles: ["user", "assistant"] },
            );
            if (
              activeProjection.thread.deletedAt !== null ||
              activeProjection.thread.archivedAt !== null ||
              !isLatestExecutedRun(activeProjection.runs, run.id)
            ) {
              return;
            }
          }

          const formatted = formatPromptSuggestionContext({
            messages: activeProjection.messages,
            runs: activeProjection.runs,
            targetRunId: run.id,
          });
          if (formatted === null) {
            return;
          }

          const project = yield* projects.get(activeProjection.thread.projectId);
          if (Option.isNone(project)) {
            return;
          }
          const worktreePath = activeProjection.thread.worktreePath;
          const worktreeExists =
            worktreePath !== null &&
            (yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => false)));
          const cwd = worktreeExists ? worktreePath : project.value.workspaceRoot;

          const resolvedSettings = resolveProjectSettings(
            activeSettings,
            activeProjection.thread.projectId,
          ).settings;
          const suggestion = yield* runSuggestionGeneration({
            cwd,
            conversation: formatted.conversation,
            projectId: activeProjection.thread.projectId,
            settings: resolvedSettings,
          });
          if (
            suggestion === null ||
            repeatsUserAttachmentPrompt(formatted.targetUserMessage, suggestion)
          ) {
            return;
          }

          // Re-check right before publishing so a newer turn or a toggle-off never receives a stale suggestion.
          const latestSettings = yield* serverSettings.getSettings.pipe(
            Effect.orElseSucceed(() => null),
          );
          if (latestSettings === null || !latestSettings.promptSuggestionsEnabled) {
            return;
          }
          const latestProjection = yield* projections.getThreadRecords(threadId, ["runs"]);
          if (
            latestProjection.thread.deletedAt !== null ||
            latestProjection.thread.archivedAt !== null ||
            !isLatestExecutedRun(latestProjection.runs, run.id)
          ) {
            return;
          }

          yield* providerSessions.publishPromptSuggestion({
            threadId,
            runId: run.id,
            text: suggestion,
            onlyIfMissing: true,
          });
        },
        (effect, threadId, run, _options?: { readonly isBackfill?: boolean }) =>
          effect.pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                Effect.logDebug("orchestration-v2.prompt-suggestion-fallback-failed", {
                  threadId,
                  runId: run.id,
                  cause,
                }),
            ),
          ),
      );

      const handleThreadDemand = Effect.fn("PromptSuggestionWorker.handleThreadDemand")(
        function* (threadId: ThreadId) {
          const settings = yield* serverSettings.getSettings.pipe(Effect.orElseSucceed(() => null));
          if (settings === null || !settings.promptSuggestionsEnabled) {
            return;
          }
          const projection = yield* projections
            .getThreadRecords(threadId, ["runs", "providerThreads"])
            .pipe(Effect.orElseSucceed(() => null));
          if (projection === null || projection.thread.sidebarHidden === true) {
            return;
          }
          const latestRun = latestExecutedRun(projection.runs);
          if (latestRun === undefined || latestRun.status !== "completed") {
            return;
          }
          const driver = yield* resolveRunDriver(latestRun, projection.providerThreads);
          if (driver === CLAUDE_DRIVER && latestRun.completedAt !== null) {
            const ageMs =
              DateTime.toEpochMillis(yield* DateTime.now) -
              DateTime.toEpochMillis(latestRun.completedAt);
            // Leave a brief window for a live Claude SDK native suggestion to arrive first.
            if (ageMs < 8_000) {
              return;
            }
          }
          if (!recordCompletedRun(latestRun.id)) {
            return;
          }
          yield* handleCompletedRun(threadId, latestRun, { isBackfill: true });
        },
        (effect, threadId) =>
          effect.pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                Effect.logDebug("orchestration-v2.prompt-suggestion-backfill-failed", {
                  threadId,
                  cause,
                }),
            ),
          ),
      );

      yield* forkParked(
        Stream.runForEach(orchestrator.streamDomainEvents, (event) => {
          if (event.type === "run.created") {
            return FiberMap.remove(workers, event.threadId);
          }
          if (event.type !== "run.updated") {
            return Effect.void;
          }
          if (event.payload.status === "completed") {
            if (!recordCompletedRun(event.payload.id)) {
              return Effect.void;
            }
            return handleCompletedRun(event.threadId, event.payload).pipe(
              FiberMap.run(workers, event.threadId),
              Effect.asVoid,
            );
          }
          if (event.payload.status !== "cancelled") {
            return FiberMap.remove(workers, event.threadId);
          }
          return Effect.void;
        }),
      );

      if (providerSessions.streamPromptSuggestionDemands !== undefined) {
        yield* forkParked(
          Stream.runForEach(providerSessions.streamPromptSuggestionDemands, (threadId) =>
            handleThreadDemand(threadId).pipe(FiberMap.run(workers, threadId), Effect.asVoid),
          ),
        );
      }
    }),
  );

export const layer = layerWithOptions();
