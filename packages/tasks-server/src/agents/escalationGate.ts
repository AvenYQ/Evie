import type { TaskAgent } from "@t3tools/tasks-contracts/v1";

import { agentRunModes, broaderRunMode, type RunModes } from "./runModes.ts";

/** Default maximum automatic escalation runs (with triggerRunId) permitted on a single task. */
export const DEFAULT_MAX_ESCALATIONS_PER_TASK = 2 as const;

export function escalationLimitFor(agent: Pick<TaskAgent, "config">): number {
  return agent.config.maxEscalationsPerTask ?? DEFAULT_MAX_ESCALATIONS_PER_TASK;
}

function isEnabledActiveAgent(agent: Pick<TaskAgent, "enabled" | "archivedAt">): boolean {
  return agent.enabled && agent.archivedAt === null;
}

function projectScopesOverlap(
  left: Pick<TaskAgent, "projectId">,
  right: Pick<TaskAgent, "projectId">,
): boolean {
  return left.projectId === null || right.projectId === null || left.projectId === right.projectId;
}

/**
 * True when an escalation worker (`escalator`) could pick up tasks worked on by `upstream`.
 * Disjoint non-empty tag sets (e.g. `["chore"]` vs `["review"]`) do not overlap.
 */
function tagScopesOverlap(
  escalator: Pick<TaskAgent, "startTags">,
  upstream: Pick<TaskAgent, "startTags">,
): boolean {
  if (escalator.startTags.length === 0 || upstream.startTags.length === 0) return true;
  return escalator.startTags.some((tag) => upstream.startTags.includes(tag));
}

function formatModes(modes: RunModes): string {
  return `${modes.runtimeMode}/${modes.interactionMode}`;
}

/**
 * Enforces Gate 3 at configuration time so `broaderRunMode` cannot silently reject an escalation
 * handoff later: an enabled escalation worker (`startRunStatuses.length > 0`) must not require
 * broader runtime/interaction modes than any overlapping enabled upstream worker it can escalate from.
 */
export function validateEscalationAgentConfig(input: {
  readonly candidate: Pick<
    TaskAgent,
    | "id"
    | "name"
    | "projectId"
    | "enabled"
    | "archivedAt"
    | "startTags"
    | "startRunStatuses"
    | "config"
  >;
  readonly existingAgents: ReadonlyArray<
    Pick<
      TaskAgent,
      | "id"
      | "name"
      | "projectId"
      | "enabled"
      | "archivedAt"
      | "startTags"
      | "startRunStatuses"
      | "config"
    >
  >;
}): string | null {
  const { candidate, existingAgents } = input;
  if (!isEnabledActiveAgent(candidate)) return null;

  const candidateModes = agentRunModes(candidate.config);
  const others = existingAgents.filter(
    (other) => other.id !== candidate.id && isEnabledActiveAgent(other),
  );

  if (candidate.startRunStatuses.length > 0) {
    for (const upstream of others) {
      if (upstream.startRunStatuses.length > 0) continue;
      if (!projectScopesOverlap(candidate, upstream) || !tagScopesOverlap(candidate, upstream)) {
        continue;
      }
      const upstreamModes = agentRunModes(upstream.config);
      const broader = broaderRunMode(candidateModes, upstreamModes);
      if (broader !== null) {
        return `Escalation worker '${candidate.name}' (${formatModes(candidateModes)}) cannot have a broader ${broader} than upstream worker '${upstream.name}' (${formatModes(upstreamModes)}). Runtime escalation refuses handoffs to broader permissions. Align both workers' runtimeMode/interactionMode (or scope their startTags so they do not overlap).`;
      }
    }
    return null;
  }

  for (const escalator of others) {
    if (escalator.startRunStatuses.length === 0) continue;
    if (!projectScopesOverlap(escalator, candidate) || !tagScopesOverlap(escalator, candidate)) {
      continue;
    }
    const escalatorModes = agentRunModes(escalator.config);
    const broader = broaderRunMode(escalatorModes, candidateModes);
    if (broader !== null) {
      return `Upstream worker '${candidate.name}' (${formatModes(candidateModes)}) has narrower ${broader} than escalation worker '${escalator.name}' (${formatModes(escalatorModes)}), which would cause escalation handoffs to be refused. Align their runtimeMode/interactionMode before saving.`;
    }
  }
  return null;
}

export function formatEscalationPermissionRefusal(input: {
  readonly escalatorName: string;
  readonly escalatorModes: RunModes;
  readonly triggerModes: RunModes | null;
}): string {
  const target = formatModes(input.escalatorModes);
  const source = input.triggerModes === null ? "unknown modes" : formatModes(input.triggerModes);
  return `Escalation to worker '${input.escalatorName}' (${target}) was refused because it requires broader permissions than the blocked run (${source}). Align both workers' runtimeMode/interactionMode or start '${input.escalatorName}' manually from Tasks.`;
}

export function formatEscalationLimitRefusal(input: {
  readonly escalatorName: string;
  readonly taskId: string;
  readonly count: number;
  readonly limit: number;
}): string {
  return `Escalation to worker '${input.escalatorName}' was refused: task '${input.taskId}' has already reached the automatic escalation limit (${input.count}/${input.limit}). Task moved to Blocked for user or main-thread intervention.`;
}
