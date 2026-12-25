import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { fileDisplayName } from "@t3tools/shared/path";
import { dynamicToolTitle } from "@t3tools/shared/toolActivityCopy";
import type { useGT } from "gt-react";
import { gtFallback } from "../i18n/gtFallback.ts";

export type BotSubagentActivityKind =
  | "command"
  | "file"
  | "search"
  | "tool"
  | "reasoning"
  | "message";

export interface BotSubagentActivityStep {
  readonly id: string;
  readonly kind: BotSubagentActivityKind;
  readonly label: string;
  readonly status: "running" | "completed" | "failed";
}

export interface BotSubagentLiveActivity {
  readonly stepCount: number;
  readonly currentAction: string | null;
  readonly recentSteps: ReadonlyArray<BotSubagentActivityStep>;
  readonly latestAssistantText: string | null;
}

export interface BotSubagentThreadSnapshot {
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
}

const MAX_RECENT_STEPS = 8;
const MAX_STEP_LABEL_CHARS = 110;
const MAX_APPLIED_RESULT_CHARS = 24_000;
const COLLAPSE_CHAR_THRESHOLD = 340;
const COLLAPSE_LINE_THRESHOLD = 7;

function clipLine(value: string, maxChars = MAX_STEP_LABEL_CHARS): string {
  const singleLine = value.replace(/\s+/gu, " ").trim();
  if (singleLine.length <= maxChars) return singleLine;
  return `${singleLine.slice(0, maxChars - 1).trimEnd()}…`;
}

function normalizeStepStatus(
  status: OrchestrationV2TurnItem["status"],
): BotSubagentActivityStep["status"] {
  if (status === "failed") return "failed";
  if (status === "running" || status === "pending" || status === "waiting") return "running";
  return "completed";
}

export function summarizeTurnItem(
  item: OrchestrationV2TurnItem,
  gt: ReturnType<typeof useGT> = gtFallback,
): BotSubagentActivityStep | null {
  const status = normalizeStepStatus(item.status);
  switch (item.type) {
    case "command_execution": {
      const desc = item.description?.trim();
      const raw =
        desc && desc.length > 0
          ? desc
          : (typeof item.input === "string" ? item.input.trim() : "") ||
            (typeof item.title === "string" ? item.title.trim() : "");
      if (!raw) return null;
      return {
        id: item.id,
        kind: "command",
        label: clipLine(raw),
        status: item.outputIndicatesFailure ? "failed" : status,
      };
    }
    case "file_change": {
      const rawFileName = typeof item.fileName === "string" ? item.fileName : "";
      if (!rawFileName) return null;
      const shortName = fileDisplayName(rawFileName) || rawFileName;
      const op = item.operation;
      const prefix = op === "create" ? gt`Created` : op === "delete" ? gt`Deleted` : gt`Updated`;
      return {
        id: item.id,
        kind: "file",
        label: clipLine(`${prefix} ${shortName}`),
        status,
      };
    }
    case "file_search": {
      const pattern = item.pattern?.trim();
      return {
        id: item.id,
        kind: "search",
        label: clipLine(pattern ? gt`Searching files: ${{ pattern }}` : gt`Searching files`),
        status,
      };
    }
    case "web_search": {
      const first = item.patterns?.[0]?.trim();
      return {
        id: item.id,
        kind: "search",
        label: clipLine(first ? gt`Web search: ${{ query: first }}` : gt`Searching web`),
        status,
      };
    }
    case "dynamic_tool": {
      const title =
        dynamicToolTitle(item.toolName, item.input, item.title) ??
        item.title?.trim() ??
        item.toolName;
      if (!title) return null;
      return {
        id: item.id,
        kind: "tool",
        label: clipLine(title),
        status,
      };
    }
    case "reasoning": {
      const firstLine = (typeof item.text === "string" ? item.text : "")
        .split(/\r?\n/u)
        .map((line) => line.replace(/^#+\s*/u, "").trim())
        .find((line) => line.length > 0);
      return {
        id: item.id,
        kind: "reasoning",
        label: clipLine(firstLine ?? gt`Analyzing...`),
        status,
      };
    }
    case "subagent": {
      const title = item.title?.trim() || gt`Subagent`;
      return {
        id: item.id,
        kind: "tool",
        label: clipLine(title),
        status,
      };
    }
    default:
      return null;
  }
}

export const EMPTY_BOT_SUBAGENT_ACTIVITY: BotSubagentLiveActivity = {
  stepCount: 0,
  currentAction: null,
  recentSteps: [],
  latestAssistantText: null,
};

/**
 * Pure derivation of a running or completed Bot subagent child thread's live steps and
 * latest assistant text, without writing noisy progress events to the parent thread.
 */
export function deriveBotSubagentLiveActivity(
  thread: BotSubagentThreadSnapshot | null | undefined,
  gt: ReturnType<typeof useGT> = gtFallback,
): BotSubagentLiveActivity {
  if (!thread) return EMPTY_BOT_SUBAGENT_ACTIVITY;

  const sortedItems = [...thread.turnItems].toSorted((a, b) => a.ordinal - b.ordinal);
  const steps: BotSubagentActivityStep[] = [];
  for (const item of sortedItems) {
    const step = summarizeTurnItem(item, gt);
    if (step !== null) {
      steps.push(step);
    }
  }

  let latestAssistantText: string | null = null;
  let streamingAssistant = false;
  for (let index = thread.messages.length - 1; index >= 0; index -= 1) {
    const message = thread.messages[index]!;
    if (message.role !== "assistant") continue;
    const trimmed = message.text.trim();
    if (trimmed.length > 0) {
      latestAssistantText = trimmed;
      streamingAssistant = message.streaming;
      break;
    }
  }

  const activeStep = steps.findLast((step) => step.status === "running");
  const latestStep = steps.at(-1) ?? null;
  const currentAction =
    activeStep?.label ??
    (streamingAssistant ? gt`Writing review findings...` : (latestStep?.label ?? null));

  return {
    stepCount: steps.length,
    currentAction,
    recentSteps: steps.slice(-MAX_RECENT_STEPS),
    latestAssistantText,
  };
}

/**
 * Removes a redundant leading `${botName}:` / `${botName} ·` prefix from a subagent task title
 * when the Bot's name is already rendered prominently beside its avatar.
 */
export function stripDuplicateBotPrefix(rawTitle: string, botName: string): string {
  const trimmed = rawTitle.trim();
  const name = botName.trim();
  if (!trimmed || !name) return trimmed;
  if (trimmed === name) return "";
  for (const sep of [":", "：", "·", "-", String.fromCharCode(0x2014)]) {
    const prefix = `${name}${sep}`;
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length).trim();
    }
    const spacedPrefix = `${name} ${sep}`;
    if (trimmed.startsWith(spacedPrefix)) {
      return trimmed.slice(spacedPrefix.length).trim();
    }
  }
  return trimmed;
}

/** True when a completed Bot report benefits from a folded preview + "Read full report" toggle. */
export function shouldCollapseReportPreview(markdown: string): boolean {
  const trimmed = markdown.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.length > COLLAPSE_CHAR_THRESHOLD) return true;
  return trimmed.split(/\r?\n/u).length > COLLAPSE_LINE_THRESHOLD;
}

/** Builds the user-reviewed handoff prompt sent to the main chat (with optional user override note). */
export function buildApplyBotSubagentResultPrompt(
  input: {
    readonly botName: string;
    readonly prompt: string;
    readonly result: string;
    readonly childThreadId: string | null;
    readonly userNote?: string | undefined;
  },
  gt: ReturnType<typeof useGT> = gtFallback,
): string {
  const trimmedResult = input.result.trim();
  const clipped =
    trimmedResult.length > MAX_APPLIED_RESULT_CHARS
      ? `${trimmedResult.slice(0, MAX_APPLIED_RESULT_CHARS).trimEnd()}\n…`
      : trimmedResult;
  const trimmedNote = input.userNote?.trim() ?? "";

  if (trimmedNote.length > 0) {
    const lines = [
      gt`Follow my instructions below using @${{ name: input.botName }}'s review findings:`,
      trimmedNote,
      "",
      gt`--- @${{ name: input.botName }}'s findings ---`,
    ];
    if (trimmedResult.length > MAX_APPLIED_RESULT_CHARS && input.childThreadId !== null) {
      lines.push(`(${input.childThreadId})`);
    }
    lines.push(clipped);
    return lines.join("\n");
  }

  const heading = gt`Apply @${{ name: input.botName }}'s findings below and proceed:`;
  const trimmedPrompt = input.prompt.trim();
  const firstPromptLine = trimmedPrompt.split(/\r?\n/u)[0]?.slice(0, 240) ?? "";
  const lines = [heading];
  if (firstPromptLine.length > 0) {
    lines.push(`> ${firstPromptLine}`);
  }
  if (trimmedResult.length > MAX_APPLIED_RESULT_CHARS && input.childThreadId !== null) {
    lines.push(`(${input.childThreadId})`);
  }
  lines.push("", clipped);
  return lines.join("\n");
}

/** Stable deterministic memory id for a user-authored standing rule saved from a review card. */
export function deriveUserMemoryId(text: string): string {
  const normalized = text.trim().toLowerCase().replace(/\s+/gu, " ");
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = Math.imul(hash ^ normalized.charCodeAt(index), 16777619) >>> 0;
  }
  return `review-rule-${hash.toString(16).padStart(8, "0")}`;
}
