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
export { PreviewAutomationBroker } from "./mcp/PreviewAutomationBroker.ts";
export { ServerEnvironment } from "./environment/ServerEnvironment.ts";
export { ProjectStoreV2 } from "./orchestration-v2/ProjectStore.ts";
export {
  isActiveRun,
  latestActiveRun,
  ThreadManagementService,
} from "./orchestration-v2/ThreadManagementService.ts";
export { ProviderRegistry } from "./provider/ProviderRegistry.ts";
export { ServerSettingsService } from "./serverSettings.ts";
export { AnalyticsService } from "./telemetry/AnalyticsService.ts";
export { forkParked } from "./serverActivation.ts";
export {
  EVIE_PRODUCT_FLAGS,
  UPSTREAM_PRODUCT_FLAGS,
  type ProductFlags,
} from "@t3tools/shared/productFlags";
