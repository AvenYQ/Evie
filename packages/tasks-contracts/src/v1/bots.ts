import {
  IsoDateTime,
  MessageId,
  NodeId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { TaskAgent, TaskAgentConfig, TaskAgentId } from "./agents.ts";
import { TaskError, TaskId, TaskResponse } from "./tasks.ts";

const botColorIds = [
  "gray",
  "blue",
  "orange",
  "black",
  "green",
  "brown",
  "purple",
  "red",
  "teal",
  "yellow",
  "coral",
  "navy",
] as const;

// Keep this order stable: bots that never picked a portrait derive theirs from their id.
export const botPortraitIds = [
  "vermeer-girl",
  "leonardo",
  "mona-lisa",
  "venus",
  "rembrandt",
  "beethoven",
  "ada",
  "socrates",
  "frida",
  "van-gogh",
  "mozart",
  "newton",
  "shakespeare",
  "napoleon",
  "cleopatra",
  "athena",
  "the-scream",
  "american-gothic",
  "the-fifer",
  "son-of-man",
  "the-milkmaid",
  "lady-with-an-ermine",
  "girl-with-peaches",
  "the-blue-boy",
  "infanta",
  "the-swing",
  "the-astronomer",
  "the-sleeping-gypsy",
] as const;
export const BotPortraitId = Schema.Literals(botPortraitIds);
export type BotPortraitId = typeof BotPortraitId.Type;

/** The portrait of a bot that never picked one, an FNV-1a hash of its id. */
export const defaultBotPortrait = (id: string): BotPortraitId => {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return botPortraitIds[hash % botPortraitIds.length]!;
};

export const BotAppearanceStyle = Schema.Literals(["portrait", "character"]);

export const botAvatarEngineIds = [
  "bloub-plush",
  "bloub-sticker",
  "bloub-matrix",
  "bloub-flat",
  "openbot-fluffy",
  "openbot-glass",
  "openbot-flat",
  "grok",
] as const;
export const BotAvatarEngineId = Schema.Literals(botAvatarEngineIds);
export type BotAvatarEngineId = typeof BotAvatarEngineId.Type;

export const botAvatarExpressionIds = [
  "natural",
  "focus",
  "curious",
  "unsure",
  "smile",
  "surprise",
  "concern",
  "firm",
  "drowsy",
] as const;
export const BotAvatarExpressionId = Schema.Literals(botAvatarExpressionIds);
export type BotAvatarExpressionId = typeof BotAvatarExpressionId.Type;

export const BotAppearance = Schema.Struct({
  /** Which face the UI draws. Missing draws the portrait; both configs stay either way. */
  style: Schema.optional(BotAppearanceStyle),
  /** The picked portrait. Missing draws `defaultBotPortrait`. */
  portrait: Schema.optional(BotPortraitId),
  /** Animated avatar renderer engine (Evie / Bloub / Grok). Missing derives a deterministic default from id. */
  avatarEngine: Schema.optional(BotAvatarEngineId),
  /** Engine-specific shape/icon id (e.g. "cloud", "octopus", "ghost", "shiba", "cat"). */
  avatarIcon: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(64))),
  /** Custom hex color (e.g. "#D97757") for animated avatar engines. */
  avatarColor: Schema.optional(TrimmedNonEmptyString.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/))),
  /** Resting personality expression shared across all avatar engines. Defaults to "natural". */
  avatarExpression: Schema.optional(BotAvatarExpressionId),
  // The shape character, drawn when `style` is "character"; older clients always draw it.
  shape: Schema.Literals([
    "drop",
    "triangle",
    "cloud",
    "circle",
    "capsule",
    "peanut",
    "diamond",
    "bean",
    "dome",
    "squircle",
    "star",
    "blob",
  ]),
  color: Schema.Literals(botColorIds),
  accessory: Schema.Literals([
    "none",
    "bowtie",
    "gentleman",
    "detective",
    "chef",
    "builder",
    "artist",
    "graduate",
    "cowboy",
    "wizard",
    "professor",
    "headphones",
    "crown",
    "pirate",
    "firefighter",
    "police",
    "nurse",
    "scientist",
    "pilot",
    "santa",
    "winter",
    "summer",
    "photographer",
    "bunny",
  ]),
});
export type BotAppearance = typeof BotAppearance.Type;

/** The look of a bot that never chose one: a capsule in a color derived from its id. */
export const defaultBotAppearance = (id: string): BotAppearance => ({
  shape: "capsule",
  color:
    botColorIds[
      [...id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0) % botColorIds.length
    ]!,
  accessory: "none",
});

/**
 * Who keeps the bot's memory. "agent": an agent with a memory of its own keeps it, and
 * Evie neither captures, sends nor offers memory tools; saved facts stay for a switch back.
 */
export const BotMemoryMode = Schema.Literals(["evie", "agent"]);
export type BotMemoryMode = typeof BotMemoryMode.Type;

export const Bot = Schema.Struct({
  agent: TaskAgent,
  /** Absent from older servers, which always keep the memory. */
  memoryMode: Schema.optional(BotMemoryMode),
  /** Missing or null draws `defaultBotAppearance` for older bots and servers. */
  appearance: Schema.optional(Schema.NullOr(BotAppearance)),
  threadId: ThreadId,
  projectId: ProjectId,
  allowedProjectIds: Schema.Array(ProjectId),
  latestTaskRun: Schema.optional(
    Schema.Struct({
      threadId: ThreadId,
      status: Schema.String,
      /** When the run ended; absent from older servers and while it runs. */
      completedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
    }),
  ),
  /**
   * Threads of the active runs of tasks started from the bot's chat, by the bot itself or
   * by any agent, plus active Bot-backed subagent threads; their approvals and questions show
   * as the bot's. Absent from older servers.
   */
  activeTaskRunThreadIds: Schema.optional(Schema.Array(ThreadId)),
  /**
   * Active child thread ids where this bot is currently running as a cross-project subagent.
   * Absent from older servers.
   */
  activeSubagentThreadIds: Schema.optional(Schema.Array(ThreadId)),
  /**
   * Whether the bot's chat has tasks, the ones its tasks menu lists (`threadTasks`), so the
   * sidebar can offer that menu once no run counts show. Absent from older servers.
   */
  chatHasTasks: Schema.optional(Schema.Boolean),
  /**
   * True when the bot's working project is a Bot-private workspace (hidden from the sidebar
   * Projects list). Absent from older servers.
   */
  privateWorkspace: Schema.optional(Schema.Boolean),
  /**
   * Unarchived agent tasks assigned to this bot with an active run or an actionable queue status
   * (`To Do`, `Queued`, `In Progress`, or `agent.startStatuses`). Absent from older servers.
   */
  openTaskCount: Schema.optional(Schema.Number),
  /**
   * Most recent trigger-matching task assigned to this bot that recorded a
   * `task.agent-not-started` event at or after `trigger_changed_at` with no subsequent run.
   * Absent from older servers.
   */
  notStartedTask: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        taskId: TaskId,
        title: Schema.String,
        reason: Schema.String,
        at: IsoDateTime,
      }),
    ),
  ),
});
export type Bot = typeof Bot.Type;

export const BotWriteInput = Schema.Struct({
  id: TaskAgentId,
  threadId: Schema.optional(ThreadId),
  projectId: ProjectId,
  allowedProjectIds: Schema.Array(ProjectId),
  name: TrimmedNonEmptyString,
  config: TaskAgentConfig,
  /** Omitted preserves the saved style. Null clears it back to `defaultBotAppearance`. */
  appearance: Schema.optional(Schema.NullOr(BotAppearance)),
  /** Omitted keeps the saved mode; a new bot starts with "evie". */
  memoryMode: Schema.optional(BotMemoryMode),
});
export type BotWriteInput = typeof BotWriteInput.Type;

/** The bot_create and bot_update tools' settings; the model fields work as agent_create's. */
const BotToolFields = {
  projectId: Schema.optional(ProjectId),
  workspaceRoot: Schema.optional(TrimmedNonEmptyString),
  /** When true, creates a dedicated private workspace for this bot (hidden from sidebar Projects). */
  createPrivateWorkspace: Schema.optional(Schema.Boolean),
  modelSelection: Schema.optional(ModelSelection),
  modelAlias: Schema.optional(TrimmedNonEmptyString),
  role: Schema.optional(TrimmedNonEmptyString),
  runtimeMode: Schema.optional(RuntimeMode),
  interactionMode: Schema.optional(ProviderInteractionMode),
  appearance: Schema.optional(Schema.NullOr(BotAppearance)),
  memoryMode: Schema.optional(BotMemoryMode),
};

export const BotCreateInput = Schema.Struct({
  id: Schema.optional(TaskAgentId),
  name: TrimmedNonEmptyString,
  instructions: TrimmedNonEmptyString,
  ...BotToolFields,
});
export type BotCreateInput = typeof BotCreateInput.Type;

export const BotUpdateInput = Schema.Struct({
  id: TaskAgentId,
  name: Schema.optional(TrimmedNonEmptyString),
  instructions: Schema.optional(TrimmedNonEmptyString),
  ...BotToolFields,
});
export type BotUpdateInput = typeof BotUpdateInput.Type;

export const BotMemoryScope = Schema.Literals(["bot", "project", "global"]);
export type BotMemoryScope = typeof BotMemoryScope.Type;

export const BotMemory = Schema.Struct({
  id: TrimmedNonEmptyString,
  agentId: TaskAgentId,
  projectId: Schema.NullOr(ProjectId),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
  source: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  /**
   * Who wrote the current text. The bot cannot change or forget a user's entry. Missing
   * (older servers) means the bot's.
   */
  owner: Schema.optional(Schema.Literals(["user", "bot"])),
  /**
   * 3-layer memory visibility: "bot" (private to this bot), "project" (shared across bots
   * in the same project), or "global" (shared across all bots for this user).
   */
  scope: Schema.optional(BotMemoryScope),
});
export type BotMemory = typeof BotMemory.Type;

/** The size limit of the memory a bot turn shows the model, in characters of its JSON. */
export const BOT_MEMORY_CONTEXT_BUDGET = 11998;

/** One memory as a bot turn shows it to the model. The budget counts this JSON. */
export const botMemoryForModel = (entry: BotMemory) => ({
  id: entry.id,
  owner: entry.owner ?? "bot",
  ...(entry.scope === "global" || entry.scope === "project" ? { scope: entry.scope } : {}),
  text: entry.text,
  updatedAt: entry.updatedAt,
});

// JSON never needs a raw "<", so escaping it keeps memory text from closing the block's tag.
export const botMemoryData = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

const memoryOwnerRank = (entry: BotMemory) => (entry.owner === "user" ? 0 : 1);
const memoryScopeRank = (entry: BotMemory) =>
  entry.scope === "global" ? 0 : entry.scope === "project" ? 1 : 2;
const memoryRank = (entry: BotMemory) => memoryOwnerRank(entry) * 3 + memoryScopeRank(entry);

/**
 * The memories a bot turn sees: the user's, then the bot's, each newest first, and the ones
 * that fit the budget. A bot has one memory; an entry's `projectId` is no longer read. Server
 * and bot page both use it; an entry too large to fit is skipped, not the end of the selection.
 */
export function botMemoryContext(memories: ReadonlyArray<BotMemory>) {
  const entries = [...memories].sort(
    (a, b) =>
      memoryRank(a) - memoryRank(b) ||
      (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? 1 : -1),
  );
  const selected: Array<BotMemory> = [];
  // The opening bracket, then each entry with the comma or closing bracket after it.
  let size = 1;
  for (const entry of entries) {
    const added = botMemoryData(botMemoryForModel(entry)).length + 1;
    if (size + added > BOT_MEMORY_CONTEXT_BUDGET) continue;
    size += added;
    selected.push(entry);
  }
  return { entries, selected, used: selected.length === 0 ? 0 : size };
}
/** Suggested by a background task run; accepting writes `targetId` as an ordinary memory. */
export const BotMemoryProposal = Schema.Struct({
  ...BotMemory.fields,
  targetId: TrimmedNonEmptyString,
  /** Why this fact remains durable (why-gate). */
  reason: Schema.optional(Schema.NullOr(Schema.String)),
  /** Verbatim quote from the source message verifying this proposal. */
  quote: Schema.optional(Schema.NullOr(Schema.String)),
  /** Message ID where `quote` was verified as a real substring. */
  sourceMessageId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type BotMemoryProposal = typeof BotMemoryProposal.Type;
export const BotMemoryWriteInput = Schema.Struct({
  agentId: TaskAgentId,
  id: TrimmedNonEmptyString,
  projectId: Schema.NullOr(ProjectId),
  text: BotMemory.fields.text,
  source: BotMemory.fields.source,
  scope: Schema.optional(BotMemoryScope),
  reason: Schema.optional(Schema.NullOr(Schema.String)),
  quote: Schema.optional(Schema.NullOr(Schema.String)),
  sourceMessageId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type BotMemoryWriteInput = typeof BotMemoryWriteInput.Type;

export const BotConsultInput = Schema.Struct({
  agentId: TaskAgentId,
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(8000)),
  contextSummary: Schema.optional(Schema.NullOr(Schema.String)),
  originThreadId: Schema.optional(Schema.NullOr(ThreadId)),
});
export type BotConsultInput = typeof BotConsultInput.Type;

export const BotConsultResult = Schema.Struct({
  agentId: TaskAgentId,
  botName: TrimmedNonEmptyString,
  reply: Schema.String,
  model: Schema.String,
  durationMs: Schema.Number,
});
export type BotConsultResult = typeof BotConsultResult.Type;

export const BotMemorySearchInput = Schema.Struct({
  agentId: TaskAgentId,
  query: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  onlyOutOfContext: Schema.optional(Schema.Boolean),
  limit: Schema.optional(Schema.Number),
});
export type BotMemorySearchInput = typeof BotMemorySearchInput.Type;

export const BotMemorySearchHit = Schema.Struct({
  entry: BotMemory,
  score: Schema.Number,
  inContext: Schema.Boolean,
});
export type BotMemorySearchHit = typeof BotMemorySearchHit.Type;

export const BotMemorySearchResult = Schema.Struct({
  totalMemories: Schema.Number,
  inContextCount: Schema.Number,
  truncatedCount: Schema.Number,
  hits: Schema.Array(BotMemorySearchHit),
});
export type BotMemorySearchResult = typeof BotMemorySearchResult.Type;

export const BotMemoryAuditInput = Schema.Struct({
  agentId: TaskAgentId,
  proposeMerges: Schema.optional(Schema.Boolean),
});
export type BotMemoryAuditInput = typeof BotMemoryAuditInput.Type;

export const BotMemoryDuplicateCluster = Schema.Struct({
  keepId: TrimmedNonEmptyString,
  duplicateIds: Schema.Array(TrimmedNonEmptyString),
  similarity: Schema.Number,
  mergedPreview: Schema.String,
});
export type BotMemoryDuplicateCluster = typeof BotMemoryDuplicateCluster.Type;

export const BotMemoryAuditResult = Schema.Struct({
  totalMemories: Schema.Number,
  inContextCount: Schema.Number,
  truncatedCount: Schema.Number,
  clusters: Schema.Array(BotMemoryDuplicateCluster),
  proposalsCreated: Schema.Number,
});
export type BotMemoryAuditResult = typeof BotMemoryAuditResult.Type;
/** The person's `@bot` message from `threadId`; the bot's reply comes back to that thread. */
export const BotMentionInput = Schema.Struct({
  agentId: TaskAgentId,
  threadId: ThreadId,
  messageId: MessageId,
  text: TrimmedNonEmptyString,
});
export type BotMentionInput = typeof BotMentionInput.Type;
export const BotMentionResult = Schema.Struct({
  /** False when the reply stays in the bot's chat, as for a chat the server has not created yet. */
  repliesHere: Schema.Boolean,
});
export type BotMentionResult = typeof BotMentionResult.Type;

export const BotListMentionOriginsInput = Schema.Struct({
  botThreadId: ThreadId,
});
export type BotListMentionOriginsInput = typeof BotListMentionOriginsInput.Type;

export const BotMentionOrigin = Schema.Struct({
  messageId: MessageId,
  originThreadId: ThreadId,
});
export type BotMentionOrigin = typeof BotMentionOrigin.Type;

export const BotListMentionOriginsResult = Schema.Struct({
  origins: Schema.Array(BotMentionOrigin),
});
export type BotListMentionOriginsResult = typeof BotListMentionOriginsResult.Type;

export const BotSubagentTriggerKind = Schema.Literals(["user_direct", "agent_delegate"]);
export type BotSubagentTriggerKind = typeof BotSubagentTriggerKind.Type;

export const BotSubagentIsolation = Schema.Literals(["shared", "worktree"]);
export type BotSubagentIsolation = typeof BotSubagentIsolation.Type;

/**
 * Direct user dispatch of a leading `@Bot` message from `originThreadId`: launches a native
 * subagent under `originThreadId` in its project workspace without disturbing the main agent
 * or queueing inside the bot's permanent 1-on-1 chat.
 */
export const BotDelegateInput = Schema.Struct({
  agentId: TaskAgentId,
  originThreadId: ThreadId,
  messageId: MessageId,
  /** Prompt text addressed to the bot. May be empty when attachments or context are supplied. */
  text: Schema.String,
  title: Schema.optional(TrimmedNonEmptyString),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  context: Schema.optional(OrchestrationMessageContext),
  isolation: Schema.optional(BotSubagentIsolation),
});
export type BotDelegateInput = typeof BotDelegateInput.Type;

export const BotDelegateResult = Schema.Struct({
  taskId: NodeId,
  childThreadId: ThreadId,
  originThreadId: ThreadId,
  projectId: ProjectId,
  agentId: TaskAgentId,
  botName: TrimmedNonEmptyString,
  triggerKind: BotSubagentTriggerKind,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
});
export type BotDelegateResult = typeof BotDelegateResult.Type;

export const BotCancelDelegateInput = Schema.Struct({
  childThreadId: ThreadId,
  reason: Schema.optional(TrimmedNonEmptyString),
});
export type BotCancelDelegateInput = typeof BotCancelDelegateInput.Type;

export const BotCancelDelegateResult = Schema.Struct({
  childThreadId: ThreadId,
  originThreadId: ThreadId,
  taskId: Schema.NullOr(NodeId),
  cancelled: Schema.Boolean,
});
export type BotCancelDelegateResult = typeof BotCancelDelegateResult.Type;

export const BotListSubagentsInput = Schema.Struct({
  agentId: TaskAgentId,
  limit: Schema.optional(Schema.Number),
});
export type BotListSubagentsInput = typeof BotListSubagentsInput.Type;

export const BotSubagentRunSummary = Schema.Struct({
  childThreadId: ThreadId,
  originThreadId: ThreadId,
  projectId: ProjectId,
  triggerKind: BotSubagentTriggerKind,
  taskId: Schema.NullOr(NodeId),
  status: Schema.String,
  startedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
  originTitle: Schema.optional(Schema.NullOr(Schema.String)),
  originDeleted: Schema.optional(Schema.Boolean),
  projectTitle: Schema.optional(Schema.NullOr(Schema.String)),
  taskTitle: Schema.optional(Schema.NullOr(Schema.String)),
  promptPreview: Schema.optional(Schema.NullOr(Schema.String)),
  resultPreview: Schema.optional(Schema.NullOr(Schema.String)),
});
export type BotSubagentRunSummary = typeof BotSubagentRunSummary.Type;

export const BotListSubagentsResult = Schema.Struct({
  runs: Schema.Array(BotSubagentRunSummary),
});
export type BotListSubagentsResult = typeof BotListSubagentsResult.Type;

export const BotWorkspaceCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  /** When provided, binds this local folder; when omitted, creates a fresh folder under `<evieHome>/bot-workspaces/`. */
  workspaceRoot: Schema.optional(TrimmedNonEmptyString),
});
export type BotWorkspaceCreateInput = typeof BotWorkspaceCreateInput.Type;

export const BotWorkspaceResult = Schema.Struct({
  projectId: ProjectId,
  title: TrimmedNonEmptyString,
  workspaceRoot: TrimmedNonEmptyString,
  /** True when this workspace is private to Bots and hidden from the sidebar Projects list. */
  privateWorkspace: Schema.Boolean,
});
export type BotWorkspaceResult = typeof BotWorkspaceResult.Type;

export const BOTS_RPC_NAMESPACE = "evie.bots.v1";
export const BOTS_RPC_METHODS = {
  list: `${BOTS_RPC_NAMESPACE}.list`,
  save: `${BOTS_RPC_NAMESPACE}.save`,
  remove: `${BOTS_RPC_NAMESPACE}.remove`,
  memory: `${BOTS_RPC_NAMESPACE}.memory`,
  remember: `${BOTS_RPC_NAMESPACE}.remember`,
  forget: `${BOTS_RPC_NAMESPACE}.forget`,
  proposals: `${BOTS_RPC_NAMESPACE}.proposals`,
  acceptProposal: `${BOTS_RPC_NAMESPACE}.acceptProposal`,
  rejectProposal: `${BOTS_RPC_NAMESPACE}.rejectProposal`,
  assign: `${BOTS_RPC_NAMESPACE}.assign`,
  extract: `${BOTS_RPC_NAMESPACE}.extract`,
  mention: `${BOTS_RPC_NAMESPACE}.mention`,
  listMentionOrigins: `${BOTS_RPC_NAMESPACE}.listMentionOrigins`,
  delegate: `${BOTS_RPC_NAMESPACE}.delegate`,
  cancelDelegate: `${BOTS_RPC_NAMESPACE}.cancelDelegate`,
  listSubagents: `${BOTS_RPC_NAMESPACE}.listSubagents`,
  createWorkspace: `${BOTS_RPC_NAMESPACE}.createWorkspace`,
  privateWorkspaces: `${BOTS_RPC_NAMESPACE}.privateWorkspaces`,
  consult: `${BOTS_RPC_NAMESPACE}.consult`,
  searchMemory: `${BOTS_RPC_NAMESPACE}.searchMemory`,
  auditMemory: `${BOTS_RPC_NAMESPACE}.auditMemory`,
} as const;
const agentInput = Schema.Struct({ agentId: TaskAgentId });
const entryInput = Schema.Struct({ ...agentInput.fields, id: TrimmedNonEmptyString });
export const BotsRpcGroup = RpcGroup.make(
  Rpc.make(BOTS_RPC_METHODS.extract, {
    payload: Schema.Struct({ ...agentInput.fields, requestId: TrimmedNonEmptyString }),
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.list, {
    payload: Schema.Struct({}),
    success: Schema.Array(Bot),
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.save, { payload: BotWriteInput, success: Bot, error: TaskError }),
  Rpc.make(BOTS_RPC_METHODS.remove, { payload: agentInput, error: TaskError }),
  Rpc.make(BOTS_RPC_METHODS.memory, {
    payload: agentInput,
    success: Schema.Array(BotMemory),
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.remember, {
    payload: BotMemoryWriteInput,
    success: BotMemory,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.forget, { payload: entryInput, error: TaskError }),
  Rpc.make(BOTS_RPC_METHODS.proposals, {
    payload: agentInput,
    success: Schema.Array(BotMemoryProposal),
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.acceptProposal, {
    payload: entryInput,
    success: BotMemory,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.rejectProposal, { payload: entryInput, error: TaskError }),
  Rpc.make(BOTS_RPC_METHODS.mention, {
    payload: BotMentionInput,
    success: BotMentionResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.listMentionOrigins, {
    payload: BotListMentionOriginsInput,
    success: BotListMentionOriginsResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.delegate, {
    payload: BotDelegateInput,
    success: BotDelegateResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.cancelDelegate, {
    payload: BotCancelDelegateInput,
    success: BotCancelDelegateResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.listSubagents, {
    payload: BotListSubagentsInput,
    success: BotListSubagentsResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.assign, {
    payload: Schema.Struct({
      ...agentInput.fields,
      requestId: TrimmedNonEmptyString,
      title: TrimmedNonEmptyString,
      description: Schema.String,
    }),
    success: TaskResponse,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.createWorkspace, {
    payload: BotWorkspaceCreateInput,
    success: BotWorkspaceResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.privateWorkspaces, {
    payload: Schema.Struct({}),
    success: Schema.Array(ProjectId),
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.consult, {
    payload: BotConsultInput,
    success: BotConsultResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.searchMemory, {
    payload: BotMemorySearchInput,
    success: BotMemorySearchResult,
    error: TaskError,
  }),
  Rpc.make(BOTS_RPC_METHODS.auditMemory, {
    payload: BotMemoryAuditInput,
    success: BotMemoryAuditResult,
    error: TaskError,
  }),
);
