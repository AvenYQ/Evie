import {
  isProviderReady,
  type ModelSelection,
  type ProjectId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  TaskAgentId,
  type ApplyRecommendedPresetResult,
  type PresetSkippedWorker,
  type TaskAgent,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import {
  DEFAULT_MAX_ESCALATIONS_PER_TASK,
  validateEscalationAgentConfig,
} from "./escalationGate.ts";
import { validateReadOnlyAgentConfig } from "./readOnlyGate.ts";
import { validateAgentReleaseStatuses } from "./statusGates.ts";

export const EVIE_RECOMMENDED_PRESET_IDS = {
  builder: TaskAgentId.make("evie-preset-builder"),
  chore: TaskAgentId.make("evie-preset-chore"),
  builderEscalation: TaskAgentId.make("evie-preset-builder-escalation"),
  reviewer: TaskAgentId.make("evie-preset-reviewer"),
  architect: TaskAgentId.make("evie-preset-architect"),
} as const;

interface PresetProviderCandidate {
  readonly driver: string;
  readonly model: string;
  readonly note?: string;
}

interface PresetWorkerSpec {
  readonly id: TaskAgentId;
  readonly name: string;
  readonly role: string;
  readonly startStatuses: ReadonlyArray<string>;
  readonly startTags: ReadonlyArray<string>;
  readonly startRunStatuses: ReadonlyArray<"failed" | "interrupted" | "blocked">;
  readonly runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  readonly readOnly?: boolean;
  readonly releaseStatuses: ReadonlyArray<string>;
  readonly maxEscalationsPerTask?: number;
  readonly instructions: string;
  /** Tried in order until a configured provider instance matches. */
  readonly providerCandidates: ReadonlyArray<PresetProviderCandidate>;
}

const READ_ONLY_FALLBACK_NOTE =
  "Antigravity cannot enforce server/sandbox-layer read-only execution (client-boundary ACP permissions only; native auto mode can bypass permission prompts), so readOnly preset workers (Reviewer, Architect) use claudeAgent (or codex fallback) to satisfy Gate 2 fail-closed rules.";

const PRESET_WORKER_SPECS: ReadonlyArray<PresetWorkerSpec> = [
  {
    id: EVIE_RECOMMENDED_PRESET_IDS.builder,
    name: "Builder (GPT)",
    role: "Builder",
    startStatuses: ["To Do"],
    startTags: ["impl"],
    startRunStatuses: [],
    runtimeMode: "full-access",
    releaseStatuses: ["In Review", "To Verify", "Needs Review", "Blocked", "Failed"],
    instructions: [
      "Implement the assigned engineering task and run relevant verification checks.",
      'When finished, call task_update with status "In Review", add the "review" tag (keeping "impl" so rejection returns to you), summarize verified results in output, and set assigneeAgentRunId to null.',
      'Never mark a task "Done". If blocked, set status to "Blocked" with clear details.',
    ].join(" "),
    providerCandidates: [{ driver: "codex", model: "gpt-6.2-astra" }],
  },
  {
    id: EVIE_RECOMMENDED_PRESET_IDS.chore,
    name: "Chore (DeepSeek)",
    role: "Chore",
    startStatuses: ["To Do"],
    startTags: ["chore"],
    startRunStatuses: [],
    // Matches Builder Escalation (GPT) so Gate 3 broaderRunMode never refuses handoff.
    runtimeMode: "full-access",
    releaseStatuses: ["In Review", "To Verify", "Needs Review", "Blocked", "Failed"],
    instructions: [
      "Handle mechanical or maintenance tasks cleanly (renames, i18n keys, formatting, scaffolding).",
      'When finished, call task_update with status "In Review", add the "review" tag, record what changed in output, and set assigneeAgentRunId to null.',
      'If blocked or unable to finish safely, set status to "Blocked" with details so Builder Escalation can take over.',
    ].join(" "),
    providerCandidates: [{ driver: "pi", model: "opencode-go/deepseek-v4.1-flash" }],
  },
  {
    id: EVIE_RECOMMENDED_PRESET_IDS.builderEscalation,
    name: "Builder Escalation (GPT)",
    role: "Escalation Builder",
    startStatuses: [],
    startTags: ["chore"],
    startRunStatuses: ["failed", "blocked"],
    // Identical runtimeMode to Chore (DeepSeek) so Gate 3 escalation always passes broaderRunMode.
    runtimeMode: "full-access",
    maxEscalationsPerTask: DEFAULT_MAX_ESCALATIONS_PER_TASK,
    releaseStatuses: ["In Review", "To Verify", "Needs Review", "Blocked", "Failed"],
    instructions: [
      "Take over a chore task after Chore (DeepSeek) failed or became blocked.",
      'Inspect the prior run\'s error/output, resolve the root cause, verify changes, and update the task to status "In Review" with the "review" tag and assigneeAgentRunId: null.',
      'Never mark a task "Done". If still blocked, set status to "Blocked" with clear findings.',
    ].join(" "),
    providerCandidates: [{ driver: "codex", model: "gpt-6.2-astra" }],
  },
  {
    id: EVIE_RECOMMENDED_PRESET_IDS.reviewer,
    name: "Reviewer",
    role: "Read-only Reviewer",
    startStatuses: ["In Review", "Needs Review"],
    startTags: ["review"],
    startRunStatuses: [],
    runtimeMode: "approval-required",
    readOnly: true,
    releaseStatuses: ["To Verify", "Needs Review", "To Do", "Blocked", "Failed"],
    instructions: [
      "Perform a strict read-only code review of the task output and workspace changes (never edit files or run mutating commands).",
      'Report your decision via a fenced task_agent_result block: if approved, set status to "To Verify" so the user/main thread can perform final acceptance; if rejecting, set status to "To Do" with concrete file:line findings (2 rejections automatically block the task and wake the originating chat).',
    ].join(" "),
    providerCandidates: [
      {
        driver: "claudeAgent",
        model: "claude-opus-5-5",
        note: "Reviewer uses claudeAgent (claude-opus-5-5) with readOnly: true because Antigravity lacks server/sandbox-layer read-only enforcement.",
      },
      {
        driver: "codex",
        model: "gpt-6.2-astra",
        note: "Reviewer fell back to codex (gpt-6.2-astra) with readOnly: true because claudeAgent was unavailable and Antigravity cannot enforce read-only.",
      },
    ],
  },
  {
    id: EVIE_RECOMMENDED_PRESET_IDS.architect,
    name: "Architect",
    role: "Read-only Architect",
    startStatuses: ["Idea", "To Design"],
    startTags: ["design"],
    startRunStatuses: [],
    runtimeMode: "approval-required",
    readOnly: true,
    releaseStatuses: ["Needs You", "Needs Input", "Blocked", "Failed"],
    instructions: [
      "Produce an independent architecture/design proposal based on first-principles codebase inspection without modifying any files.",
      'Report the finished proposal in a fenced task_agent_result block with status "Needs You" so the user can review and make the final decision.',
    ].join(" "),
    providerCandidates: [
      {
        driver: "claudeAgent",
        model: "claude-opus-5-5",
        note: "Architect uses claudeAgent (claude-opus-5-5) with readOnly: true because Antigravity lacks server/sandbox-layer read-only enforcement.",
      },
      {
        driver: "codex",
        model: "gpt-6.2-astra",
        note: "Architect fell back to codex (gpt-6.2-astra) with readOnly: true because claudeAgent was unavailable and Antigravity cannot enforce read-only.",
      },
    ],
  },
];

function pickProvider(
  providers: ReadonlyArray<ServerProvider>,
  driver: string,
): ServerProvider | undefined {
  const matching = providers.filter((provider) => provider.driver === driver);
  return matching.find((provider) => isProviderReady(provider)) ?? matching[0];
}

function resolvePresetSelection(
  providers: ReadonlyArray<ServerProvider>,
  candidates: ReadonlyArray<PresetProviderCandidate>,
): { readonly modelSelection: ModelSelection; readonly note?: string } | null {
  for (const candidate of candidates) {
    const provider = pickProvider(providers, candidate.driver);
    if (provider === undefined) continue;
    return {
      modelSelection: {
        instanceId: provider.instanceId,
        model: candidate.model,
      },
      ...(candidate.note === undefined ? {} : { note: candidate.note }),
    };
  }
  return null;
}

/**
 * Builds (and optionally persists) Evie's recommended multi-model worker preset.
 * Never called automatically on startup; only invoked when the user explicitly requests it.
 */
export const applyRecommendedPreset = Effect.fn("EviePreset.applyRecommendedPreset")(
  function* (input: {
    readonly repository: TaskRepositoryShape;
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly projectId: ProjectId | null;
    readonly dryRun: boolean;
    readonly onUpserted?: (agent: TaskAgent) => Effect.Effect<void>;
  }): Effect.fn.Return<ApplyRecommendedPresetResult, unknown> {
    const timestamp = DateTime.formatIso(yield* DateTime.now);
    const existingAgents = [...(yield* input.repository.listAllAgents())];
    const createdOrUpdated: TaskAgent[] = [];
    const skipped: PresetSkippedWorker[] = [];
    const notes: string[] = [READ_ONLY_FALLBACK_NOTE];

    for (const spec of PRESET_WORKER_SPECS) {
      const resolved = resolvePresetSelection(input.providers, spec.providerCandidates);
      if (resolved === null) {
        const wanted = spec.providerCandidates.map((c) => `${c.driver}/${c.model}`).join(" or ");
        skipped.push({
          id: spec.id,
          name: spec.name,
          reason: `No configured provider instance found for ${wanted}. Configure the provider in Settings and apply the preset again.`,
        });
        continue;
      }
      if (resolved.note !== undefined) {
        notes.push(resolved.note);
      }

      const existing = existingAgents.find((agent) => agent.id === spec.id);
      const candidate: TaskAgent = {
        id: spec.id,
        projectId: input.projectId,
        name: spec.name,
        enabled: true,
        startStatuses: [...spec.startStatuses],
        startTags: [...spec.startTags],
        startRunStatuses: [...spec.startRunStatuses],
        config: {
          role: spec.role,
          modelSelection: resolved.modelSelection,
          runtimeMode: spec.runtimeMode,
          interactionMode: "default",
          ...(spec.readOnly === true ? { readOnly: true } : {}),
          releaseStatuses: [...spec.releaseStatuses],
          ...(spec.maxEscalationsPerTask !== undefined
            ? { maxEscalationsPerTask: spec.maxEscalationsPerTask }
            : {}),
          instructions: spec.instructions,
        },
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
        archivedAt: null,
      };

      const validationError =
        validateAgentReleaseStatuses(candidate.config.releaseStatuses) ??
        validateReadOnlyAgentConfig({ config: candidate.config, providers: input.providers }) ??
        validateEscalationAgentConfig({
          candidate,
          existingAgents: [
            ...existingAgents.filter((agent) => agent.id !== candidate.id),
            ...createdOrUpdated.filter((agent) => agent.id !== candidate.id),
          ],
        });

      if (validationError !== null) {
        skipped.push({
          id: spec.id,
          name: spec.name,
          reason: validationError,
        });
        continue;
      }

      if (input.dryRun) {
        createdOrUpdated.push(candidate);
        continue;
      }

      const saved = yield* input.repository.upsertAgent(candidate);
      createdOrUpdated.push(saved);
      const existingIndex = existingAgents.findIndex((agent) => agent.id === saved.id);
      if (existingIndex >= 0) {
        existingAgents[existingIndex] = saved;
      } else {
        existingAgents.push(saved);
      }
      if (input.onUpserted !== undefined) {
        yield* input.onUpserted(saved);
      }
    }

    return {
      dryRun: input.dryRun,
      agents: createdOrUpdated,
      skipped,
      notes,
    };
  },
);
