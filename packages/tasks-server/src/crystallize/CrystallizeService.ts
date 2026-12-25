import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { MessageId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { verifyQuoteInSourceText } from "@t3tools/shared/evieAssistContracts";
import {
  CRYSTALLIZE_RPC_METHODS as M,
  CRYSTALLIZE_RPC_NAMESPACE,
  CrystallizeRpcGroup,
  PERSON_OPEN_STATUS,
  TaskError,
  TaskId,
  TaskTag,
  type CrystallizeCheckIssue,
  type CrystallizeCheckResult,
  type CrystallizeCommitResult,
  type CrystallizePayload,
} from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import {
  defineNamespacedRpcContribution,
  ProjectStoreV2,
  ServerConfig,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { BotService } from "../bots/BotService.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { PromptAppService, sanitizePromptAppId } from "../promptApps/PromptAppService.ts";

/**
 * Pure Crystal-inspired mechanical checklist gate (~70 lines):
 * Every crystallized artifact must satisfy required fields for its kind, cite at least one
 * source quote, and pass substring verification against actual messages when message refs exist.
 */
export function evaluateCrystallizeChecklist(
  payload: CrystallizePayload,
  verifiedQuotes: ReadonlyMap<string, boolean>,
): CrystallizeCheckResult {
  const issues: CrystallizeCheckIssue[] = [];

  if (!payload.title.trim()) {
    issues.push({ field: "title", code: "missing_field", message: "Title is required." });
  }
  if (!payload.body.trim()) {
    issues.push({ field: "body", code: "missing_field", message: "Artifact content is required." });
  }
  if (!payload.reason.trim()) {
    issues.push({
      field: "reason",
      code: "missing_field",
      message: "Provide a brief reason explaining why this knowledge stays durable.",
    });
  }
  if (payload.kind === "bot_memory" && !payload.botId) {
    issues.push({
      field: "botId",
      code: "missing_field",
      message: "Choose a target Bot for this memory proposal.",
    });
  }
  if (payload.kind === "skill" && !payload.skillSlug?.trim() && !payload.title.trim()) {
    issues.push({
      field: "skillSlug",
      code: "missing_field",
      message: "A skill slug is required.",
    });
  }

  if (payload.sources.length === 0) {
    issues.push({
      field: "sources",
      code: "missing_source",
      message: "At least one cited source quote is required before crystallizing.",
    });
  }

  let verifiedSourceCount = 0;
  payload.sources.forEach((source, index) => {
    const key = `${index}`;
    const verified = verifiedQuotes.get(key);
    if (verified === false) {
      issues.push({
        field: `sources[${index}]`,
        code: "unverified_quote",
        message: "Cited quote does not appear verbatim in the referenced message.",
      });
    } else if (source.quote.trim().length >= 4) {
      verifiedSourceCount += 1;
    } else {
      issues.push({
        field: `sources[${index}]`,
        code: "missing_source",
        message: "Source quote is too short to verify.",
      });
    }
  });

  return {
    ok: issues.length === 0,
    issues,
    verifiedSourceCount,
  };
}

export interface CrystallizeServiceShape {
  readonly validate: (
    payload: CrystallizePayload,
  ) => Effect.Effect<CrystallizeCheckResult, TaskError>;
  readonly commit: (
    payload: CrystallizePayload,
  ) => Effect.Effect<CrystallizeCommitResult, TaskError>;
}

export class CrystallizeService extends Context.Service<
  CrystallizeService,
  CrystallizeServiceShape
>()("evie/CrystallizeService") {}

const asError = (cause: unknown) =>
  cause instanceof TaskError
    ? cause
    : new TaskError({ message: "Evie couldn't crystallize this artifact.", cause });

const make = Effect.gen(function* () {
  const bots = yield* BotService;
  const promptApps = yield* PromptAppService;
  const repository = yield* TaskRepository;
  const threads = yield* ThreadManagementService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* SecureRandom.SecureRandom;
  const configOpt = yield* Effect.serviceOption(ServerConfig);
  const projectsOpt = yield* Effect.serviceOption(ProjectStoreV2);

  const verifySources = Effect.fn("CrystallizeService.verifySources")(function* (
    payload: CrystallizePayload,
  ) {
    const verified = new Map<string, boolean>();
    for (let i = 0; i < payload.sources.length; i += 1) {
      const source = payload.sources[i]!;
      if (source.threadId && source.messageId) {
        const map = yield* threads
          .getMessagesById(source.threadId, [MessageId.make(source.messageId)])
          .pipe(Effect.orElseSucceed(() => new Map()));
        const msg = map.get(MessageId.make(source.messageId));
        verified.set(`${i}`, msg !== undefined && verifyQuoteInSourceText(source.quote, msg.text));
      } else {
        verified.set(`${i}`, source.quote.trim().length >= 4);
      }
    }
    return verified;
  });

  const validate: CrystallizeServiceShape["validate"] = Effect.fn("CrystallizeService.validate")(
    function* (payload) {
      const verified = yield* verifySources(payload);
      const result = evaluateCrystallizeChecklist(payload, verified);
      const extraIssues = [...result.issues];

      if (payload.kind === "bot_memory" && payload.botId && payload.memoryId) {
        const existing = yield* bots.memory(payload.botId).pipe(Effect.orElseSucceed(() => []));
        const conflict = existing.find(
          (entry) => entry.id === payload.memoryId && entry.owner === "user",
        );
        if (conflict) {
          extraIssues.push({
            field: "memoryId",
            code: "conflict",
            message: `Memory '${payload.memoryId}' is locked by the user. Pick a new memory id.`,
          });
        }
      }

      return {
        ok: extraIssues.length === 0,
        issues: extraIssues,
        verifiedSourceCount: result.verifiedSourceCount,
      } satisfies CrystallizeCheckResult;
    },
    Effect.mapError(asError),
  );

  const commit: CrystallizeServiceShape["commit"] = Effect.fn("CrystallizeService.commit")(
    function* (payload) {
      const check = yield* validate(payload);
      if (!check.ok) {
        return yield* new TaskError({
          message:
            check.issues[0]?.message ?? "Crystallize mechanical gate rejected this artifact.",
          code: "crystallize_gate_failed",
        });
      }

      const primarySource = payload.sources[0];
      const runStamp = `crystallize-${DateTime.formatIso(yield* DateTime.now).slice(0, 19)}`;

      if (payload.kind === "bot_memory") {
        if (!payload.botId) {
          return yield* new TaskError({ message: "Target bot is required." });
        }
        const memoryId = sanitizePromptAppId(payload.memoryId ?? payload.title);
        const proposal = yield* bots.propose({
          agentId: payload.botId,
          id: TrimmedNonEmptyString.make(memoryId),
          projectId: null,
          text: TrimmedNonEmptyString.make(payload.body.trim().slice(0, 2000)),
          source: TrimmedNonEmptyString.make(
            primarySource?.threadId ? `crystallize:${primarySource.threadId}` : "crystallize",
          ),
          reason: payload.reason.trim().slice(0, 400),
          quote: primarySource?.quote.trim().slice(0, 400) ?? null,
          sourceMessageId: primarySource?.messageId ?? null,
          sourceThreadId: primarySource?.threadId ?? undefined,
          runId: runStamp,
        });
        return {
          kind: "bot_memory",
          targetId: proposal?.id ?? memoryId,
          targetPath: null,
          summary: `Submitted verified memory proposal '${memoryId}' for user review.`,
        } satisfies CrystallizeCommitResult;
      }

      if (payload.kind === "prompt_app") {
        const saved = yield* promptApps.save({
          id: TrimmedNonEmptyString.make(sanitizePromptAppId(payload.skillSlug ?? payload.title)),
          name: payload.title,
          description: payload.summary || payload.reason,
          scope: payload.promptAppScope ?? (payload.projectId ? "project" : "global"),
          projectId: payload.projectId ?? null,
          mode: payload.botId ? "bot" : "draft",
          botId: payload.botId ?? null,
          fields: payload.promptAppFields ?? [],
          template: TrimmedNonEmptyString.make(payload.body.trim()),
        });
        return {
          kind: "prompt_app",
          targetId: saved.id,
          targetPath: saved.filePath,
          summary: `Saved Prompt App '${saved.name}' to ${saved.filePath}.`,
        } satisfies CrystallizeCommitResult;
      }

      if (payload.kind === "skill") {
        const slug = sanitizePromptAppId(payload.skillSlug ?? payload.title);
        let skillsRoot = path.resolve(
          Option.isSome(configOpt) ? configOpt.value.baseDir : ".",
          "skills",
        );
        if (payload.projectId && Option.isSome(projectsOpt)) {
          const shell = yield* projectsOpt.value
            .getShell(payload.projectId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isSome(shell)) {
            skillsRoot = path.resolve(shell.value.workspaceRoot, ".agents", "skills");
          }
        }
        const skillDir = path.resolve(skillsRoot, slug);
        const rel = path.relative(skillsRoot, skillDir);
        if (rel.startsWith("..") || path.isAbsolute(rel)) {
          return yield* new TaskError({ message: "Invalid skill directory path." });
        }
        yield* fs.makeDirectory(skillDir, { recursive: true });
        const skillPath = path.join(skillDir, "SKILL.md");
        const quoteLines = payload.sources.map((s) => `> "${s.quote.trim()}"`).join("\n");
        const markdown = [
          "---",
          `name: ${slug}`,
          `description: ${JSON.stringify(payload.summary || payload.title)}`,
          "---",
          "",
          `# ${payload.title}`,
          "",
          payload.body.trim(),
          "",
          "## Provenance",
          `- Why: ${payload.reason.trim()}`,
          quoteLines,
          "",
        ].join("\n");
        yield* fs.writeFileString(skillPath, markdown);
        return {
          kind: "skill",
          targetId: slug,
          targetPath: skillPath,
          summary: `Created SKILL.md '${slug}' at ${skillPath}.`,
        } satisfies CrystallizeCommitResult;
      }

      // kind === "automation": creates a structured routine task ready for scheduling.
      const at = DateTime.formatIso(yield* DateTime.now);
      let projectId = payload.projectId ?? null;
      if (!projectId && Option.isSome(projectsOpt)) {
        const shells = yield* projectsOpt.value.listShells().pipe(Effect.orElseSucceed(() => []));
        projectId = shells[0]?.id ?? null;
      }
      if (!projectId) {
        return yield* new TaskError({
          message: "A project is required to crystallize an automation.",
        });
      }
      const taskId = TaskId.make(`routine-${yield* crypto.uuidV4()}`);
      const saved = yield* repository.upsert({
        id: taskId,
        projectId,
        title: payload.title,
        description: `${payload.body.trim()}\n\nWhy: ${payload.reason.trim()}`,
        output: null,
        status: PERSON_OPEN_STATUS,
        priority: null,
        createdBy: "user",
        assigneeAgentRunId: null,
        sourceThreadId: primarySource?.threadId ?? null,
        sourceRunId: null,
        rootThreadId: primarySource?.threadId ?? null,
        parentTaskId: null,
        parentRunId: null,
        metadata: { crystallized: true, reason: payload.reason, sources: payload.sources },
        tags: [
          TaskTag.make("evie:crystallized"),
          ...(payload.botId ? [TaskTag.make(`bot:${payload.botId}`)] : []),
        ],
        audience: "person",
        kind: "routine",
        createdAt: at,
        updatedAt: at,
        actor: { type: "person" },
      });
      return {
        kind: "automation",
        targetId: saved.id,
        targetPath: null,
        summary: `Created routine task '${saved.title}' ready for scheduling.`,
      } satisfies CrystallizeCommitResult;
    },
    Effect.mapError(asError),
  );

  return { validate, commit } satisfies CrystallizeServiceShape;
});

export const CrystallizeServiceLive = Layer.effect(CrystallizeService, make);

export const CRYSTALLIZE_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "evie-crystallize-rpc-v1",
  ownerId: "evie.tasks",
  version: 1,
  namespace: CRYSTALLIZE_RPC_NAMESPACE,
  group: CrystallizeRpcGroup,
  requiredScopes: {
    [M.validate]: AuthOrchestrationReadScope,
    [M.commit]: AuthOrchestrationOperateScope,
  },
  handlers: () =>
    CrystallizeRpcGroup.toLayer(
      CrystallizeRpcGroup.of({
        [M.validate]: (payload) => Effect.flatMap(CrystallizeService, (s) => s.validate(payload)),
        [M.commit]: (payload) => Effect.flatMap(CrystallizeService, (s) => s.commit(payload)),
      }),
    ),
});
