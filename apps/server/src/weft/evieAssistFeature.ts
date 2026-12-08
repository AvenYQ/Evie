// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fast synchronous SHA-256 digest for bounded in-memory translation cache keys.
import * as NodeCrypto from "node:crypto";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ModelSelection,
  type ProjectId,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
  type ServerSettings as ServerSettingsValue,
  TextGenerationError,
  type ThreadId,
} from "@t3tools/contracts";
import {
  EVIE_ASSIST_RPC_METHODS,
  EVIE_ASSIST_RPC_NAMESPACE,
  EvieAssistError,
  EvieAssistRpcGroup,
  type EvieEnhancePromptInput,
  type EvieTranslateInput,
  needsTranslationForLocale,
  redactSensitiveContext,
} from "@t3tools/shared/evieAssistContracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as GitManager from "../git/GitManager.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { defineNamespacedRpcContribution } from "../product/RpcContribution.ts";
import { defineExperimentalServerFeature } from "../product/ServerProduct.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  buildEviePromptEnhancePrompt,
  buildEvieTranslationPrompt,
  sanitizeEvieGeneratedText,
} from "./evieAssistPrompts.ts";

const EVIE_ASSIST_FEATURE_ID = "evie.assist" as const;
const RULE_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"] as const;
const MAX_RULE_CHARS = 3_500;
const MAX_GIT_FILES = 25;
const MAX_RECENT_TURNS_CHARS = 2_400;
const MAX_TRANSLATE_INPUT_CHARS = 12_000;
const MAX_DRAFT_INPUT_CHARS = 12_000;
const MAX_SERVER_TRANSLATION_CACHE_ENTRIES = 256;

const isTextGenerationError = Schema.is(TextGenerationError);
const isEvieAssistError = Schema.is(EvieAssistError);

function toAssistError(cause: unknown, fallbackMessage: string): EvieAssistError {
  if (isEvieAssistError(cause)) return cause;
  if (isTextGenerationError(cause)) {
    const detail = cause.detail.trim();
    return new EvieAssistError({
      message: detail.length > 0 ? detail : fallbackMessage,
      code: "text_generation_failed",
      cause,
    });
  }
  const rawMessage = cause instanceof Error ? cause.message.trim() : "";
  return new EvieAssistError({
    message: rawMessage.length > 0 ? rawMessage : fallbackMessage,
    code: "assist_failed",
    cause,
  });
}

function truncateSafe(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n…(truncated)`;
}

function hashTranslationKey(input: {
  readonly kind: string;
  readonly targetLocale: string;
  readonly text: string;
}): string {
  const digest = NodeCrypto.createHash("sha256")
    .update(`${input.kind}\0${input.targetLocale.toLowerCase()}\0${input.text}`)
    .digest("hex");
  return `${input.kind}:${input.targetLocale.toLowerCase()}:${digest}`;
}

class BoundedTranslationCache {
  private readonly entries = new Map<string, string>();
  private readonly inFlight = new Map<string, Deferred.Deferred<string, EvieAssistError>>();

  get(key: string): string | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: string): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > MAX_SERVER_TRANSLATION_CACHE_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  getInFlight(key: string): Deferred.Deferred<string, EvieAssistError> | undefined {
    return this.inFlight.get(key);
  }

  setInFlight(key: string, deferred: Deferred.Deferred<string, EvieAssistError>): void {
    this.inFlight.set(key, deferred);
  }

  deleteInFlight(key: string): void {
    this.inFlight.delete(key);
  }
}

const serverTranslationCache = new BoundedTranslationCache();

type AssistModelPurpose = "enhance" | "translate";

const FAST_MODEL_SLUG_RE = /flash|haiku|mini|nano/i;

function fastModelRank(slug: string, purpose: AssistModelPurpose): number | null {
  const lower = slug.toLowerCase();
  const isFlashLite = lower.includes("flash-lite") || lower.includes("flash_lite");
  const isFlash = lower.includes("flash") && !isFlashLite;
  const isHaiku = lower.includes("haiku");
  const isMini = lower.includes("mini");
  const isNano = lower.includes("nano");

  if (purpose === "translate") {
    if (isFlashLite) return 0;
    if (isFlash) return 1;
    if (isNano) return 2;
    if (isHaiku) return 3;
    if (isMini) return 4;
    return null;
  }
  if (isFlash) return 0;
  if (isFlashLite) return 1;
  if (isHaiku) return 2;
  if (isMini) return 3;
  if (isNano) return 4;
  return null;
}

/**
 * Picks a fast, economical model (preferring Flash-Lite / Flash / Haiku / Mini)
 * when the user leaves Evie Assist on automatic model selection.
 */
export function pickFastAssistModelSelection(input: {
  readonly settings: ServerSettingsValue;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly projectId: ProjectId | null | undefined;
  readonly purpose: AssistModelPurpose;
  readonly explicitSelection: ModelSelection | null | undefined;
}): ModelSelection {
  if (input.explicitSelection) {
    return input.explicitSelection;
  }
  const scoped = input.projectId
    ? resolveProjectSettings(input.settings, input.projectId).settings
    : input.settings;
  const baseline =
    scoped.textGenerationModelSelection ??
    resolveSpeechPostProcessingModelSelection(input.settings, input.providers);

  // Respect the user's configured text generation model if it is already a fast model.
  if (FAST_MODEL_SLUG_RE.test(baseline.model)) {
    return baseline;
  }

  const providers = input.providers;
  if (providers && providers.length > 0) {
    let best: { readonly rank: number; readonly selection: ModelSelection } | null = null;
    for (const provider of providers) {
      if (
        !provider.enabled ||
        !provider.installed ||
        provider.status === "error" ||
        provider.auth.status === "unauthenticated" ||
        !isProviderAvailable(provider) ||
        !isProviderTextGenerationCapable(provider) ||
        !resolveProjectProviderInstanceEnabled(
          input.settings,
          input.projectId ?? null,
          provider.instanceId,
        )
      ) {
        continue;
      }
      for (const model of provider.models) {
        if (model.supportsTextGeneration === false) continue;
        const rank = fastModelRank(model.slug, input.purpose);
        if (rank === null) continue;
        if (best === null || rank < best.rank) {
          best = {
            rank,
            selection: { instanceId: provider.instanceId, model: model.slug },
          };
        }
      }
    }
    if (best !== null) {
      return best.selection;
    }
  }

  return baseline;
}

const resolveAssistModelSelection = Effect.fn("EvieAssist.resolveModelSelection")(
  function* (input: {
    readonly projectId: ProjectId | null | undefined;
    readonly purpose: AssistModelPurpose;
    readonly explicitSelection: ModelSelection | null | undefined;
  }) {
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const providerRegistryOpt = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError((cause) => toAssistError(cause, "Could not read server model settings.")),
    );
    const providers = Option.isSome(providerRegistryOpt)
      ? yield* providerRegistryOpt.value.getProviders.pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
    return pickFastAssistModelSelection({
      settings,
      providers,
      projectId: input.projectId,
      purpose: input.purpose,
      explicitSelection: input.explicitSelection,
    });
  },
);

const resolveWorkspaceRoot = Effect.fn("EvieAssist.resolveWorkspaceRoot")(function* (
  projectId: ProjectId | null | undefined,
  explicitRoot: string | null | undefined,
) {
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const trimmedExplicit = explicitRoot?.trim();
  if (trimmedExplicit) {
    if (Option.isNone(fsOpt)) return trimmedExplicit;
    const exists = yield* fsOpt.value
      .exists(trimmedExplicit)
      .pipe(Effect.orElseSucceed(() => false));
    if (exists) return trimmedExplicit;
  }
  if (!projectId) return undefined;
  const projectsOpt = yield* Effect.serviceOption(ProjectStore.ProjectStoreV2);
  if (Option.isNone(projectsOpt)) return undefined;
  const project = yield* projectsOpt.value
    .get(projectId)
    .pipe(Effect.orElseSucceed(() => Option.none()));
  if (Option.isNone(project)) return undefined;
  const root = project.value.workspaceRoot;
  if (Option.isNone(fsOpt)) return root;
  const exists = yield* fsOpt.value.exists(root).pipe(Effect.orElseSucceed(() => false));
  return exists ? root : undefined;
});

const readProjectRulesContext = Effect.fn("EvieAssist.readProjectRules")(function* (
  workspaceRoot: string,
) {
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  const pathOpt = yield* Effect.serviceOption(Path.Path);
  if (Option.isNone(fsOpt) || Option.isNone(pathOpt)) return undefined;
  const fs = fsOpt.value;
  const path = pathOpt.value;

  for (const fileName of RULE_FILES) {
    const filePath = path.join(workspaceRoot, fileName);
    const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) continue;
    const content = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
    const cleaned = redactSensitiveContext(content.trim());
    if (cleaned.length === 0) continue;
    return {
      fileName,
      content: truncateSafe(cleaned, MAX_RULE_CHARS),
    };
  }
  return undefined;
});

const readGitStatusContext = Effect.fn("EvieAssist.readGitStatus")(function* (
  workspaceRoot: string,
) {
  const gitOpt = yield* Effect.serviceOption(GitManager.GitManager);
  if (Option.isNone(gitOpt)) return undefined;
  const local = yield* gitOpt.value
    .localStatus({ cwd: workspaceRoot })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!local || !local.isRepo) return undefined;

  const lines: string[] = [];
  if (local.refName) lines.push(`Branch: ${local.refName}`);
  const changed = local.workingTree.files.slice(0, MAX_GIT_FILES);
  if (changed.length > 0) {
    lines.push("Changed files:");
    for (const file of changed) {
      lines.push(`- ${file.path} (+${file.insertions}/-${file.deletions})`);
    }
    if (local.workingTree.files.length > MAX_GIT_FILES) {
      lines.push(`- …and ${local.workingTree.files.length - MAX_GIT_FILES} more files`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : undefined;
});

const readRecentTurnsContext = Effect.fn("EvieAssist.readRecentTurns")(function* (
  threadId: ThreadId,
) {
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService);
  if (Option.isNone(threadsOpt)) return undefined;
  const records = yield* threadsOpt.value
    .getThreadRecords(threadId, ["messages"], { messageRoles: ["user", "assistant"] })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!records) return undefined;
  const completed = records.messages
    .filter((message) => !message.streaming && message.text.trim().length > 0)
    .slice(-4);
  if (completed.length === 0) return undefined;

  const parts = completed.map((message) => {
    const role = message.role === "user" ? "User" : "Assistant";
    const text = truncateSafe(redactSensitiveContext(message.text.trim()), 650);
    return `${role}: ${text}`;
  });
  return truncateSafe(parts.join("\n\n"), MAX_RECENT_TURNS_CHARS);
});

const runTextGenerationPrompt = Effect.fn("EvieAssist.runTextGenerationPrompt")(function* (input: {
  readonly prompt: string;
  readonly projectId: ProjectId | null | undefined;
  readonly purpose: AssistModelPurpose;
  readonly explicitSelection: ModelSelection | null | undefined;
}) {
  const textGenOpt = yield* Effect.serviceOption(TextGeneration.TextGeneration);
  const fsOpt = yield* Effect.serviceOption(FileSystem.FileSystem);
  if (Option.isNone(textGenOpt) || Option.isNone(fsOpt)) {
    return yield* new EvieAssistError({
      message: "Text generation is not available in this server runtime.",
      code: "unavailable",
    });
  }
  const modelSelection = yield* resolveAssistModelSelection({
    projectId: input.projectId,
    purpose: input.purpose,
    explicitSelection: input.explicitSelection,
  });
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const cwd = yield* fsOpt.value.makeTempDirectoryScoped({ prefix: "evie-assist-" });
      return yield* textGenOpt.value.generateTranscriptionPostProcessing({
        cwd,
        prompt: input.prompt,
        modelSelection,
      });
    }),
  ).pipe(Effect.mapError((cause) => toAssistError(cause, "Text generation request failed.")));
});

export const enhancePrompt = Effect.fn("EvieAssist.enhancePrompt")(function* (
  input: EvieEnhancePromptInput,
) {
  const draft = truncateSafe(input.draft.trim(), MAX_DRAFT_INPUT_CHARS);
  if (draft.length === 0) {
    return yield* new EvieAssistError({
      message: "Draft prompt is empty.",
      code: "empty_draft",
    });
  }

  const workspaceRoot = yield* resolveWorkspaceRoot(input.projectId, input.workspaceRoot);
  const contextTags: string[] = [];

  const projectRules =
    input.includeProjectRules !== false && workspaceRoot
      ? yield* readProjectRulesContext(workspaceRoot)
      : undefined;
  if (projectRules) contextTags.push(projectRules.fileName);

  const gitSummary =
    input.includeGitStatus !== false && workspaceRoot
      ? yield* readGitStatusContext(workspaceRoot)
      : undefined;
  if (gitSummary) contextTags.push("git");

  const recentTurns =
    input.includeRecentTurns !== false && input.threadId
      ? yield* readRecentTurnsContext(input.threadId)
      : undefined;
  if (recentTurns) contextTags.push("history");

  const prompt = buildEviePromptEnhancePrompt(draft, {
    projectRules,
    gitSummary,
    recentTurns,
    customPreference: input.customPreference,
    targetLocale: input.targetLocale,
  });

  const generated = yield* runTextGenerationPrompt({
    prompt,
    projectId: input.projectId,
    purpose: "enhance",
    explicitSelection: input.modelSelection,
  });
  const enhanced = sanitizeEvieGeneratedText(generated.transcription, "enhance");
  return {
    enhanced: enhanced.length > 0 ? enhanced : draft,
    contextTags,
  };
});

export const translateText = Effect.fn("EvieAssist.translateText")(function* (
  input: EvieTranslateInput,
) {
  const sourceText = truncateSafe(input.text.trim(), MAX_TRANSLATE_INPUT_CHARS);
  if (!needsTranslationForLocale(sourceText, input.targetLocale)) {
    return { translated: sourceText };
  }

  const cacheKey = hashTranslationKey({
    kind: input.kind,
    targetLocale: input.targetLocale,
    text: sourceText,
  });
  const cached = serverTranslationCache.get(cacheKey);
  if (cached !== undefined) {
    return { translated: cached };
  }

  const pending = serverTranslationCache.getInFlight(cacheKey);
  if (pending !== undefined) {
    const translated = yield* Deferred.await(pending);
    return { translated };
  }

  const deferred = yield* Deferred.make<string, EvieAssistError>();
  serverTranslationCache.setInFlight(cacheKey, deferred);

  let settled = false;
  return yield* runTextGenerationPrompt({
    prompt: buildEvieTranslationPrompt({
      kind: input.kind,
      text: sourceText,
      targetLocale: input.targetLocale,
    }),
    projectId: input.projectId,
    purpose: "translate",
    explicitSelection: input.modelSelection,
  }).pipe(
    Effect.map((generated) => {
      const cleaned = sanitizeEvieGeneratedText(generated.transcription, input.kind);
      return cleaned.length > 0 ? cleaned : sourceText;
    }),
    Effect.onExit((exit) =>
      Effect.gen(function* () {
        settled = true;
        serverTranslationCache.deleteInFlight(cacheKey);
        if (Exit.isSuccess(exit)) {
          serverTranslationCache.set(cacheKey, exit.value);
          yield* Deferred.succeed(deferred, exit.value).pipe(Effect.ignore);
          return;
        }
        const error = toAssistError(Cause.squash(exit.cause), "Translation failed.");
        yield* Deferred.fail(deferred, error).pipe(Effect.ignore);
      }),
    ),
    Effect.ensuring(
      Effect.suspend(() => {
        if (settled) return Effect.void;
        serverTranslationCache.deleteInFlight(cacheKey);
        return Deferred.fail(
          deferred,
          new EvieAssistError({ message: "Translation cancelled.", code: "cancelled" }),
        ).pipe(Effect.ignore);
      }),
    ),
    Effect.map((translated) => ({ translated })),
  );
});

const EVIE_ASSIST_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "evie-assist-rpc-v1",
  ownerId: EVIE_ASSIST_FEATURE_ID,
  version: 1,
  namespace: EVIE_ASSIST_RPC_NAMESPACE,
  group: EvieAssistRpcGroup,
  requiredScopes: {
    [EVIE_ASSIST_RPC_METHODS.enhancePrompt]: AuthOrchestrationOperateScope,
    [EVIE_ASSIST_RPC_METHODS.translate]: AuthOrchestrationReadScope,
  },
  handlers: () =>
    EvieAssistRpcGroup.toLayer({
      [EVIE_ASSIST_RPC_METHODS.enhancePrompt]: (payload) => enhancePrompt(payload),
      [EVIE_ASSIST_RPC_METHODS.translate]: (payload) => translateText(payload),
    }),
});

export const EVIE_ASSIST_SERVER_FEATURE = defineExperimentalServerFeature({
  id: EVIE_ASSIST_FEATURE_ID,
  version: 1,
  rpc: [EVIE_ASSIST_RPC_CONTRIBUTION],
});
