/**
 * Persisted per-thread dismissal state for the right-hand Bot Cockpit.
 * Desktop bot chats (>= 1080px) auto-open the cockpit until dismissed.
 */

const STORAGE_KEY = "evie:bot-workbench-dismissed:v1";
const MAX_STORED_KEYS = 200;

/** Minimum viewport width (px) to auto-open the inline right cockpit beside chat. */
export const BOT_WORKBENCH_AUTO_OPEN_MIN_WIDTH = 1080;

function readDismissedKeys(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}

function writeDismissedKeys(keys: readonly string[]) {
  if (typeof window === "undefined") return;
  try {
    const bounded = keys.slice(-MAX_STORED_KEYS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    // Ignore private-browsing or storage quota errors.
  }
}

export function isBotWorkbenchDismissed(threadKey: string): boolean {
  return readDismissedKeys().includes(threadKey);
}

export function setBotWorkbenchDismissed(threadKey: string, dismissed: boolean): void {
  const current = readDismissedKeys().filter((key) => key !== threadKey);
  if (dismissed) current.push(threadKey);
  writeDismissedKeys(current);
}

export interface AutoOpenDecisionInput {
  readonly threadKey: string;
  readonly viewportWidth: number;
  readonly isPanelOpen: boolean;
  readonly surfaceCount: number;
  readonly closeRevision: number;
}

/**
 * Pure decision rule for whether a bot chat should auto-open its right cockpit.
 * Never overrides an existing surface or an explicit user close action.
 */
export function shouldAutoOpenBotWorkbench(input: AutoOpenDecisionInput): boolean {
  if (input.viewportWidth < BOT_WORKBENCH_AUTO_OPEN_MIN_WIDTH) return false;
  if (input.isPanelOpen) return false;
  if (input.surfaceCount > 0) return false;
  if (input.closeRevision > 0) return false;
  return !isBotWorkbenchDismissed(input.threadKey);
}

/**
 * Formats a bot's memories as a clean Orca-style `MEMORY.md` document for export/copy.
 */
export function formatBotMemoryMarkdown(input: {
  readonly botName: string;
  readonly role?: string | undefined;
  readonly entries: ReadonlyArray<{
    readonly text: string;
    readonly owner?: "user" | "bot" | undefined;
    readonly updatedAt: string;
  }>;
}): string {
  const locked = input.entries.filter((entry) => entry.owner === "user");
  const learned = input.entries.filter((entry) => entry.owner !== "user");
  const lines: string[] = [`# ${input.botName}: MEMORY.md`];
  if (input.role && input.role.trim().length > 0) {
    lines.push("", `> ${input.role.trim()}`);
  }
  lines.push("", "## Locked Rules (User)");
  if (locked.length === 0) {
    lines.push("_None yet._");
  } else {
    for (const entry of locked) {
      lines.push(`- ${entry.text.replaceAll("\n", "\n  ")}`);
    }
  }
  lines.push("", "## Learned Facts (Bot)");
  if (learned.length === 0) {
    lines.push("_None yet._");
  } else {
    for (const entry of learned) {
      lines.push(`- ${entry.text.replaceAll("\n", "\n  ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
