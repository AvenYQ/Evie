/**
 * Upstream feature flags and UI surface variants for product builds.
 * Adapted from Up.computer (`productFlags.ts`, MIT License, krl-gr/upcomputer).
 */
import type { ExecutionEnvironmentCapabilities } from "@t3tools/contracts/environment";

export interface ProductFlags {
  /** Pull requests for users: the PR page, panels, badges, settings and shortcuts, review guides. */
  readonly pullRequests: boolean;
  /**
   * Pull requests for agents: the link and watch tools, the jobs that link, sync and watch PRs and
   * wake the thread, and the runtime instructions that tell agents to use them.
   */
  readonly pullRequestAgentTools: boolean;
  /**
   * The terminal as a right-panel surface: its launcher entry, its tab, the
   * shortcuts used while a terminal has focus, and the terminal font setting.
   */
  readonly terminalSurface: boolean;
  /**
   * The rest of the integrated terminal: the bottom drawer and its toggle,
   * project scripts, "Run in terminal", and the worktree setup terminal.
   */
  readonly terminal: boolean;
  /** The settled-thread lifecycle: settle, auto-settle, the Settled section. Snooze stays. */
  readonly threadSettlement: boolean;
  /** Devices and simulators: the device panel, its settings, the device agent tools. */
  readonly devices: boolean;
  /** Outside agents signing in to `/mcp` with OAuth, and the `/connect-agent` approval page. */
  readonly mcpOAuth: boolean;
  /**
   * Scheduled tasks that run on a webhook: the "On webhook" trigger, the hook
   * route, and Connect holding webhook requests while offline.
   */
  readonly scheduledTaskWebhooks: boolean;
  /** The macOS desktop app offering itself as the default web browser. */
  readonly defaultBrowser: boolean;
  /** Installing the CLI on the PATH from Settings: `evie` in Evie, `t3` upstream. */
  readonly cliCommand: boolean;
  /** MCP apps rendered and run inline in threads. */
  readonly mcpApps: boolean;
  /** The notes on usage data, in onboarding and in Settings, with the privacy policy link. */
  readonly usageDataNotice: boolean;
  /** Linking a T3 Chat account for more Connect tunnels: the account page and upgrade links. */
  readonly t3Chat: boolean;
  /** Triage an issue from the command palette; its playbook files reports upstream. */
  readonly triage: boolean;
  /**
   * Switching every connected machine along with this app's update track. It
   * looks up the target release of the `t3` package on npm.
   */
  readonly fleetTrackSwitch: boolean;
  /**
   * Offers of upstream's phone app (the Welcome page's phone section, Settings'
   * Mobile app row).
   */
  readonly mobileApp: boolean;
  /** Upstream's standalone `t3` installer (t3.codes/install.sh), offered where a computer needs the CLI. */
  readonly standaloneCli: boolean;
  /**
   * Upstream's Issues: the Issues page and its sidebar and command palette entries, issue panels,
   * linked issue rows, and issue links opening in the app.
   */
  readonly issues: boolean;
}

export type ProductFlag = keyof ProductFlags;

export const UPSTREAM_PRODUCT_FLAGS: ProductFlags = Object.freeze({
  pullRequests: true,
  pullRequestAgentTools: true,
  terminalSurface: true,
  terminal: true,
  threadSettlement: true,
  devices: true,
  mcpOAuth: true,
  scheduledTaskWebhooks: true,
  defaultBrowser: true,
  cliCommand: true,
  mcpApps: true,
  usageDataNotice: true,
  t3Chat: true,
  triage: true,
  fleetTrackSwitch: true,
  mobileApp: true,
  standaloneCli: true,
  issues: true,
});

export const EVIE_PRODUCT_FLAGS: ProductFlags = Object.freeze({
  ...UPSTREAM_PRODUCT_FLAGS,
});

/**
 * UI surfaces a product can replace with its own version. Each one is either
 * `upstream` (upstream's UI) or `evie` (Evie's version behind a minimal hook).
 */
export type ProductSurfaceVariant = "upstream" | "evie";

export interface ProductSurfaces {
  /** The sidebar's Projects section, in place of the header's project scope button. */
  readonly sidebarProjects: ProductSurfaceVariant;
  /** Compact or upstream thread rows in the sidebar list. */
  readonly sidebarThreadRow: ProductSurfaceVariant;
  /** The sidebar's titlebar row. */
  readonly sidebarHeader: ProductSurfaceVariant;
  /** The composer footer controls and layout. */
  readonly composerFooter: ProductSurfaceVariant;
  /** The context row under the composer. */
  readonly composerContextRow: ProductSurfaceVariant;
  /** The sidebar translucency/vibrancy treatment on macOS desktop. */
  readonly sidebarVibrancy: ProductSurfaceVariant;
  /** The sidebar footer's update and notification control. */
  readonly sidebarNotifications: ProductSurfaceVariant;
  /** The desktop sidebar's layout and collapse mode. */
  readonly sidebarLayout: ProductSurfaceVariant;
  /** The thread details card on the chat canvas. */
  readonly threadDetailsCard: ProductSurfaceVariant;
  /** First run onboarding flow. */
  readonly onboarding: ProductSurfaceVariant;
  /** Post Connect sign-in onboarding flow. */
  readonly connectOnboarding: ProductSurfaceVariant;
}

export type ProductSurface = keyof ProductSurfaces;

export const UPSTREAM_PRODUCT_SURFACES: ProductSurfaces = Object.freeze({
  sidebarProjects: "upstream",
  sidebarThreadRow: "upstream",
  sidebarHeader: "upstream",
  composerFooter: "upstream",
  composerContextRow: "upstream",
  sidebarVibrancy: "upstream",
  sidebarNotifications: "upstream",
  sidebarLayout: "upstream",
  threadDetailsCard: "upstream",
  onboarding: "upstream",
  connectOnboarding: "upstream",
});

export const EVIE_PRODUCT_SURFACES: ProductSurfaces = Object.freeze({
  ...UPSTREAM_PRODUCT_SURFACES,
  sidebarLayout: "evie",
});

type CapabilityKey = {
  [K in keyof ExecutionEnvironmentCapabilities]-?: NonNullable<
    ExecutionEnvironmentCapabilities[K]
  > extends boolean
    ? K
    : never;
}[keyof ExecutionEnvironmentCapabilities];

interface HiddenPieces {
  /** Environment capabilities the server stops advertising, so every client hides their UI. */
  readonly capabilities: ReadonlyArray<CapabilityKey>;
  /** Keybinding commands dropped from the resolved bindings, by prefix or exact name. */
  readonly keybindingCommands: ReadonlyArray<string>;
  /** Settings search items, by id. Keybinding items follow `keybindingCommands`. */
  readonly settingsSearchIds: ReadonlyArray<string>;
  /** Right-panel launcher entries, by label. */
  readonly rightPanelSurfaces: ReadonlyArray<string>;
}

const HIDDEN_PIECES: Readonly<Record<ProductFlag, HiddenPieces>> = {
  pullRequests: {
    capabilities: [
      "pullRequests",
      "pullRequestChecks",
      "threadPullRequests",
      "threadPullRequestWatch",
      "pullRequestStackActions",
      "threadPullRequestLinking",
    ],
    keybindingCommands: ["pullRequest."],
    settingsSearchIds: [
      "pull-request-merge-method",
      "remove-agent-credits-on-merge",
      "pull-request-routing",
      "auto-settle-merged-threads",
      "review-guides",
      "review-guide-model",
      "review-guide-instructions",
      "pull-request-links-open-in-app",
    ],
    rightPanelSurfaces: ["Pull request", "Linked items"],
  },
  pullRequestAgentTools: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  terminalSurface: {
    capabilities: [],
    keybindingCommands: ["terminal."],
    settingsSearchIds: ["terminal-font"],
    rightPanelSurfaces: ["Terminal"],
  },
  terminal: {
    capabilities: [],
    keybindingCommands: ["terminal.toggle", "script."],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  threadSettlement: {
    capabilities: [
      "threadSettlement",
      "threadAutoSettlement",
      "threadAutoSettleOptOut",
      "threadAutoSettlementScope",
      "settledWorktreeCleanup",
    ],
    keybindingCommands: ["thread.settle"],
    settingsSearchIds: [
      "auto-settle-inactive-threads",
      "auto-settle-merged-threads",
      "keep-threads-with-pull-requests",
      "days-before-auto-settle",
    ],
    rightPanelSurfaces: [],
  },
  devices: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [
      "device-sources",
      "agent-device-access",
      "device-hub",
      "device-platform-support",
    ],
    rightPanelSurfaces: ["Device"],
  },
  mcpOAuth: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  scheduledTaskWebhooks: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: ["hold-webhooks-while-offline"],
    rightPanelSurfaces: [],
  },
  defaultBrowser: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  cliCommand: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: ["cli-command"],
    rightPanelSurfaces: [],
  },
  mcpApps: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  usageDataNotice: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: ["privacy-policy"],
    rightPanelSurfaces: [],
  },
  t3Chat: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  triage: {
    capabilities: ["triage"],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  fleetTrackSwitch: {
    capabilities: ["npmReleaseLookup"],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  mobileApp: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: ["mobile-app"],
    rightPanelSurfaces: [],
  },
  standaloneCli: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
  issues: {
    capabilities: [],
    keybindingCommands: [],
    settingsSearchIds: [],
    rightPanelSurfaces: [],
  },
};

function hiddenPieces(flags: ProductFlags): ReadonlyArray<HiddenPieces> {
  return (Object.keys(HIDDEN_PIECES) as ProductFlag[])
    .filter((flag) => !flags[flag])
    .map((flag) => HIDDEN_PIECES[flag]);
}

/** Capability overrides for the environment descriptor; empty with upstream flags. */
export function hiddenProductCapabilities(
  flags: ProductFlags,
): Partial<Record<CapabilityKey, false>> {
  return Object.fromEntries(
    hiddenPieces(flags).flatMap((pieces) => pieces.capabilities.map((key) => [key, false])),
  );
}

function matchesCommand(patterns: ReadonlyArray<string>, command: string): boolean {
  return patterns.some((pattern) =>
    pattern.endsWith(".") ? command.startsWith(pattern) : command === pattern,
  );
}

export function isProductKeybindingCommandShown(flags: ProductFlags, command: string): boolean {
  return !hiddenPieces(flags).some((pieces) => matchesCommand(pieces.keybindingCommands, command));
}

const KEYBINDING_SEARCH_ID_PREFIX = "keybinding-";

export function isProductSettingsSearchItemShown(flags: ProductFlags, id: string): boolean {
  if (id.startsWith(KEYBINDING_SEARCH_ID_PREFIX)) {
    return isProductKeybindingCommandShown(flags, id.slice(KEYBINDING_SEARCH_ID_PREFIX.length));
  }
  return !hiddenPieces(flags).some((pieces) => pieces.settingsSearchIds.includes(id));
}

export function isProductRightPanelSurfaceShown(flags: ProductFlags, label: string): boolean {
  return !hiddenPieces(flags).some((pieces) => pieces.rightPanelSurfaces.includes(label));
}
