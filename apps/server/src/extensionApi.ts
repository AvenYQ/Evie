// Adapted from Up.computer (MIT).
/** Build-time feature API. Keep server and CLI entry points out of its dependency graph. */
export * from "./product/FeatureMigrations.ts";
export * from "./product/HttpRouteContribution.ts";
export * from "./product/RpcContribution.ts";
export * from "./product/ServerProduct.ts";
export type { AnyProviderDriver, ProviderDriver } from "@t3tools/provider-core/server/driver";
export type { BuiltInDriversEnv } from "./provider/builtInDrivers.ts";
export { McpInvocationContext, hiddenFromOutsideClients } from "./mcp/McpInvocationContext.ts";
export * as McpToolAccess from "./mcp/McpToolAccess.ts";
export { resultToolkitRegistration } from "./mcp/McpHttpServer.ts";
export { PreviewAutomationBroker } from "./mcp/PreviewAutomationBroker.ts";
export { ServerEnvironment } from "./environment/ServerEnvironment.ts";
export { ProjectStoreV2 } from "./orchestration-v2/ProjectStore.ts";
export { EventSinkV2 } from "./orchestration-v2/EventSink.ts";
export { OrchestrationEventStore } from "./persistence/OrchestrationEventStore.ts";
export {
  OrchestratorCommandRejectedError,
  type OrchestratorV2DispatchResult,
} from "./orchestration-v2/Orchestrator.ts";
export {
  BOT_ROOM_MIRROR_THREAD_PREFIX,
  BOT_ROOM_MIRROR_WORKSPACE_DIR_NAME,
  botRoomMirrorThreadId,
  isMobileMirrorProject,
  isMobileMirrorThreadId,
  markMobileMirrorProjectId,
  parseBotRoomIdFromMirrorThreadId,
  registerMobileMirrorProjectId,
  registerThreadCommandInterceptor,
  type ThreadCommandInterceptor,
} from "./product/MobileClientView.ts";
export {
  isActiveRun,
  latestActiveRun,
  ThreadManagementService,
} from "./orchestration-v2/ThreadManagementService.ts";
export { ThreadLaunchService } from "./orchestration-v2/ThreadLaunchService.ts";
export { GitVcsDriver } from "./vcs/GitVcsDriver.ts";
export {
  interactionModeRank,
  providerOptionDescriptors,
  runtimeModeRank,
  withoutAgentModePicks,
} from "./mcp/delegatedTaskModes.ts";
export { derive as deriveOrchestrationIds } from "@t3tools/provider-core/server/IdAllocator";
export {
  delegatedTaskProgress,
  delegatedTaskReportRuns,
  SUBAGENT_RESULT_TURN_ITEM_TYPES,
  subagentResultForRun,
} from "@t3tools/provider-core/server/subagentProjection";
export { ProviderRegistry } from "./provider/ProviderRegistry.ts";
export {
  namesOrchestrationTool,
  registerOrchestrationInstructionsResolver,
} from "@t3tools/provider-core/server/orchestrationInstructions";
export {
  registerRestartContinuationGate,
  type RestartContinuationGate,
} from "./orchestration-v2/RestartContinuationGate.ts";
export {
  isReadOnlyThread,
  markReadOnlyThread,
  registerReadOnlyThreadResolver,
  unmarkReadOnlyThread,
  type ReadOnlyThreadResolver,
} from "./orchestration-v2/ReadOnlyThreads.ts";
export { registerTurnContextResolver, TurnContextRefusal } from "./orchestration-v2/TurnContext.ts";
export { registerThreadProjectMoveGate } from "./orchestration-v2/ThreadProjectMoveGate.ts";
export { registerToolCallHintsResolver, type ToolCallHint } from "./provider/ToolCallHints.ts";
export { registerToolSearchFilter } from "./mcp/McpToolExposure.ts";
export {
  makeFeatureProjects,
  makeOptionalFeatureProjectReader,
  makeOptionalFeatureProjects,
  type FeatureProjectReader,
  type FeatureProjects,
  type FeatureProjectSummary,
} from "./product/FeatureProjects.ts";
export { BackgroundNotices } from "./background/BackgroundNotices.ts";
export { ServerConfig } from "./config.ts";
export { extractedTextPath } from "./attachmentPaths.ts";
export {
  attachmentRelativePath,
  createAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  planAttachmentClaim,
  resolveAttachmentPath,
} from "./attachmentStore.ts";
export { DocumentText } from "./provider/DocumentText.ts";
export { parseBase64DataUrl } from "./imageMime.ts";
export { GitManager } from "./git/GitManager.ts";
export { ServerSettingsService } from "./serverSettings.ts";
export { TextGeneration } from "./textGeneration/TextGeneration.ts";
export { TextGenerators } from "./textGeneration/TextGenerators.ts";
export { AnalyticsService } from "./telemetry/AnalyticsService.ts";
export { forkParked } from "./serverActivation.ts";
export {
  EVIE_PRODUCT_FLAGS,
  UPSTREAM_PRODUCT_FLAGS,
  type ProductFlags,
} from "@t3tools/shared/productFlags";
