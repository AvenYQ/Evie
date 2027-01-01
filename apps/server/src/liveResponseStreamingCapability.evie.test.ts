import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as AcpRegistryRuntimeCoordinator from "@t3tools/provider-acp-registry/server/AcpRegistryRuntimeCoordinator";
import * as AcpRegistrySupport from "@t3tools/provider-acp-registry/server/AcpRegistrySupport";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import * as RelayClient from "@t3tools/shared/relayClient";
import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { AuthSessionId, EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  CLIENT_CAPABILITIES_QUERY_PARAM,
  HTTP_USAGE_LIMIT_SOURCES_CAPABILITY,
  LIVE_RESPONSE_STREAMING_CAPABILITY,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  SETTINGS_SECRET_REFERENCES_CAPABILITY,
} from "@t3tools/contracts/environment";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import type { ServerConfigStreamEvent } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcServer from "effect/rpc/RpcServer";
import { describe, expect } from "vite-plus/test";
import { layerTestAnalytics } from "../testkit/AnalyticsFixtures.ts";

import * as AssetSigner from "./assets/AssetSigner.ts";
import * as WorkspacePreviewRevisions from "./assets/WorkspacePreviewRevisions.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as PairingGrantStore from "./auth/PairingGrantStore.ts";
import * as RpcAuthorization from "./auth/RpcAuthorization.ts";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as SessionStore from "./auth/SessionStore.ts";
import * as HomeWidgets from "./homeWidgets.ts";
import * as BackgroundPolicy from "./background/BackgroundPolicy.ts";
import * as CheckpointDiffQuery from "./checkpointing/CheckpointDiffQuery.ts";
import * as CheckpointStore from "./checkpointing/CheckpointStore.ts";
import * as NpmRelease from "./cloud/npmRelease.ts";
import * as ServerSelfUpdate from "./cloud/selfUpdate.ts";
import * as ServerConfigModule from "./config.ts";
import * as DeviceService from "./device/DeviceService.ts";
import * as ProcessDiagnostics from "./diagnostics/ProcessDiagnostics.ts";
import * as ProcessResourceMonitor from "./diagnostics/ProcessResourceMonitor.ts";
import * as TraceDiagnostics from "./diagnostics/TraceDiagnostics.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as RemoteOpenTargets from "./environment/RemoteOpenTargets.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import * as EnvironmentTheme from "./environmentTheme.ts";
import * as FeedbackStore from "./feedback/FeedbackStore.ts";
import * as GitWorkflowService from "./git/GitWorkflowService.ts";
import * as GuestShareService from "./guest/GuestShareService.ts";
import * as IssueService from "./issue/IssueService.ts";
import * as IssueTrackerConnections from "./issue/IssueTrackerConnections.ts";
import * as Keybindings from "./keybindings.ts";
import * as AgentMcpServers from "./mcp/AgentMcpServers.ts";
import * as PreviewAutomationBroker from "./mcp/PreviewAutomationBroker.ts";
import * as McpAppRequests from "./mcpApps/McpAppRequests.ts";
import * as McpSignIn from "./mcpApps/McpSignIn.ts";
import * as OtlpEndpointCheck from "./observability/OtlpEndpointCheck.ts";
import * as CommandOutputHub from "./orchestration-v2/CommandOutputHub.ts";
import * as NativeChildWorkQuery from "./orchestration-v2/NativeChildWorkQuery.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import * as PullRequestSyncReactor from "./orchestration-v2/PullRequestSyncReactor.ts";
import * as ThreadIssueService from "./orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunchService from "./orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "./orchestration-v2/ThreadManagementService.ts";
import * as ThreadSearch from "./orchestration-v2/ThreadSearch.ts";
import * as ThreadViewers from "./orchestration-v2/ThreadViewers.ts";
import * as PeerClientPairing from "./peer/PeerClientPairing.ts";
import * as PeerLinkRequests from "./peer/PeerLinkRequests.ts";
import * as PeerLinks from "./peer/PeerLinks.ts";
import * as PeerThreadRelay from "./peer/PeerThreadRelay.ts";
import * as ThreadHandoff from "./peer/handoff/ThreadHandoff.ts";
import * as DatabaseStorage from "./persistence/DatabaseStorage.ts";
import * as OrchestrationEventStore from "./persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ManagedPolicy from "./policy/ManagedPolicy.ts";
import * as PreviewManager from "./preview/Manager.ts";
import * as PortScanner from "./preview/PortScanner.ts";
import * as ServerBrowser from "./preview/ServerBrowser.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as AgentSessionImporter from "./project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "./project/AgentSessionScanner.ts";
import * as ManagedProjectFolders from "./project/ManagedProjectFolders.ts";
import * as ProjectCloneTracker from "./project/ProjectCloneTracker.ts";
import * as ProjectEnrichment from "./project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./project/ProjectFaviconResolver.ts";
import * as ProjectService from "./project/ProjectService.ts";
import * as ProjectSetupScriptRunner from "./project/ProjectSetupScriptRunner.ts";
import * as RepositoryIdentityResolver from "./project/RepositoryIdentityResolver.ts";
import * as ThreadWorkspaceService from "./project/ThreadWorkspaceService.ts";
import * as WorktreeSetupTracker from "./project/WorktreeSetupTracker.ts";
import * as AcpRegistrySessions from "./provider/AcpRegistrySessions.ts";
import * as AntigravityInstallation from "./provider/AntigravityInstallation.ts";
import * as CodexInstallation from "./provider/CodexInstallation.ts";
import * as DocumentText from "./provider/DocumentText.ts";
import * as ModelManifest from "./provider/ModelManifest.ts";
import * as ProviderAuthService from "./provider/ProviderAuthService.ts";
import * as ProviderInstanceRegistry from "./provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "./provider/ProviderRegistry.ts";
import * as ProviderInstallation from "./provider/providerInstallation.ts";
import * as ProviderMaintenanceRunner from "./provider/providerMaintenanceRunner.ts";
import * as PullRequestReviewGuideService from "./pullRequest/PullRequestReviewGuideService.ts";
import * as PullRequestService from "./pullRequest/PullRequestService.ts";
import * as HostResources from "./resourceTelemetry/HostResources.ts";
import * as ResourceTelemetry from "./resourceTelemetry/ResourceTelemetry.ts";
import * as ReviewService from "./review/ReviewService.ts";
import * as ScheduledTasks from "./scheduledTasks/ScheduledTaskService.ts";
import * as SecretCheck from "./secrets/SecretCheck.ts";
import * as SecretRequests from "./secrets/SecretRequests.ts";
import * as ServerLifecycleEvents from "./serverLifecycleEvents.ts";
import * as ServerRuntimeStartup from "./serverRuntimeStartup.ts";
import * as ServerSettingsModule from "./serverSettings.ts";
import * as SourceControlDiscovery from "./sourceControl/SourceControlDiscovery.ts";
import * as SourceControlRepositoryService from "./sourceControl/SourceControlRepositoryService.ts";
import * as SourceControlSignIn from "./sourceControl/SourceControlSignIn.ts";
import * as BuiltInDrivers from "./sourceControl/builtInDrivers.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import * as TextGenerators from "./textGeneration/TextGenerators.ts";
import * as TriageService from "./triage/TriageService.ts";
import * as UsageLimitSources from "./usage/UsageLimitSources.ts";
import * as UsageService from "./usage/UsageService.ts";
import * as VcsProvisioningService from "./vcs/VcsProvisioningService.ts";
import * as VcsStatusBroadcaster from "./vcs/VcsStatusBroadcaster.ts";
import * as Workflows from "./workflows/Workflows.ts";
import * as WorkflowRuntime from "./workflows/WorkflowRuntime.ts";
import * as LayoutCommandApprovalWrites from "./workspace/LayoutCommandApprovalWrites.ts";
import * as TaskFolders from "./workspace/TaskFolders.ts";
import * as WorkspaceEntries from "./workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";
import * as WorkspaceFolders from "./workspace/WorkspaceFolders.ts";
import * as WorkspacePaths from "./workspace/WorkspacePaths.ts";
import * as WrappedService from "./wrapped/WrappedService.ts";
import { ThreadWorktreeRestore } from "./workspace/restoreMissingWorktree.ts";
import { layerWsRpc, readSettingsClient, WS_RPC_SERVER_OPTIONS } from "./ws.ts";

// Official T3 Code 2.4.0 clients strictly decode responseStreamingMode as "turn" | "paragraph".
const OfficialUpstreamResponseStreamingMode = Schema.Literals(["turn", "paragraph"]);
const OfficialUpstreamSettingsStreamingShape = Schema.Struct({
  responseStreamingMode: OfficialUpstreamResponseStreamingMode,
  projectSettingsOverrides: Schema.Record(
    Schema.String,
    Schema.Struct({
      responseStreamingMode: Schema.optionalKey(OfficialUpstreamResponseStreamingMode),
    }),
  ),
});
const decodeOfficialUpstreamStreaming = Schema.decodeUnknownSync(
  OfficialUpstreamSettingsStreamingShape,
);

const PROJECT_LIVE = ProjectId.make("project-live");
const PROJECT_TURN = ProjectId.make("project-turn");
const PROJECT_PARAGRAPH = ProjectId.make("project-paragraph");
const PROJECT_INHERITED = ProjectId.make("project-inherited");

const OFFICIAL_T3_MOBILE_2_4_0_URL = new URL(
  `wss://host.test/ws?${ORCHESTRATION_PROTOCOL_QUERY_PARAM}=${ORCHESTRATION_PROTOCOL_VERSION}&${CLIENT_CAPABILITIES_QUERY_PARAM}=${SETTINGS_SECRET_REFERENCES_CAPABILITY},${HTTP_USAGE_LIMIT_SOURCES_CAPABILITY}`,
);
const EVIE_CLIENT_URL = new URL(
  `wss://host.test/ws?${ORCHESTRATION_PROTOCOL_QUERY_PARAM}=${ORCHESTRATION_PROTOCOL_VERSION}&${CLIENT_CAPABILITIES_QUERY_PARAM}=${SETTINGS_SECRET_REFERENCES_CAPABILITY},${HTTP_USAGE_LIMIT_SOURCES_CAPABILITY},${LIVE_RESPONSE_STREAMING_CAPABILITY}`,
);

describe("redactServerSettingsForClient liveResponseStreaming capability", () => {
  it("downgrades top-level and project-level 'live' to 'paragraph' when capability is omitted or false", () => {
    const liveEntryWithUnknown = {
      responseStreamingMode: "live" as const,
      defaultAutoPull: true,
      futureUnknownFlag: "preserve-me",
    } as ServerSettings["projectSettingsOverrides"][ProjectId];
    const turnEntry = { responseStreamingMode: "turn" as const, defaultAutoPull: false };
    const paragraphEntry = { responseStreamingMode: "paragraph" as const };
    const inheritedEntry = { defaultAutoPull: true };
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      responseStreamingMode: "live",
      projectSettingsOverrides: {
        [PROJECT_LIVE]: liveEntryWithUnknown,
        [PROJECT_TURN]: turnEntry,
        [PROJECT_PARAGRAPH]: paragraphEntry,
        [PROJECT_INHERITED]: inheritedEntry,
      },
    };

    expect(() => decodeOfficialUpstreamStreaming(settings)).toThrow();

    for (const client of [
      { secretReferences: true, httpUsageLimitSources: true },
      { secretReferences: true, httpUsageLimitSources: true, liveResponseStreaming: false },
    ]) {
      const redacted = ServerSettingsModule.redactServerSettingsForClient(settings, client);
      expect(redacted.responseStreamingMode).toBe("paragraph");
      expect(redacted.projectSettingsOverrides[PROJECT_LIVE]).toEqual({
        responseStreamingMode: "paragraph",
        defaultAutoPull: true,
        futureUnknownFlag: "preserve-me",
      });
      expect(redacted.projectSettingsOverrides[PROJECT_TURN]).toBe(turnEntry);
      expect(redacted.projectSettingsOverrides[PROJECT_PARAGRAPH]).toBe(paragraphEntry);
      expect(redacted.projectSettingsOverrides[PROJECT_INHERITED]).toBe(inheritedEntry);
      // Must not mutate input objects.
      expect(settings.responseStreamingMode).toBe("live");
      expect(settings.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode).toBe("live");
      // Must satisfy official upstream T3 Code 2.4.0's strict schema.
      expect(decodeOfficialUpstreamStreaming(redacted)).toEqual({
        responseStreamingMode: "paragraph",
        projectSettingsOverrides: {
          [PROJECT_LIVE]: { responseStreamingMode: "paragraph" },
          [PROJECT_TURN]: { responseStreamingMode: "turn" },
          [PROJECT_PARAGRAPH]: { responseStreamingMode: "paragraph" },
          [PROJECT_INHERITED]: {},
        },
      });
    }
  });

  it("leaves non-live streaming modes untouched and avoids copying projectSettingsOverrides when unnecessary", () => {
    const projectOverrides: ServerSettings["projectSettingsOverrides"] = {
      [PROJECT_TURN]: { responseStreamingMode: "turn", defaultAutoPull: true },
      [PROJECT_PARAGRAPH]: { responseStreamingMode: "paragraph" },
      [PROJECT_INHERITED]: { defaultAutoPull: false },
    };
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      responseStreamingMode: "turn",
      projectSettingsOverrides: projectOverrides,
    };

    const redacted = ServerSettingsModule.redactServerSettingsForClient(settings, {
      secretReferences: true,
      liveResponseStreaming: false,
    });
    expect(redacted.responseStreamingMode).toBe("turn");
    expect(redacted.projectSettingsOverrides).toEqual(projectOverrides);
    expect(redacted.projectSettingsOverrides[PROJECT_TURN]).toBe(projectOverrides[PROJECT_TURN]);
    expect(redacted.projectSettingsOverrides[PROJECT_PARAGRAPH]).toBe(
      projectOverrides[PROJECT_PARAGRAPH],
    );
    expect(redacted.projectSettingsOverrides[PROJECT_INHERITED]).toBe(
      projectOverrides[PROJECT_INHERITED],
    );
  });

  it("preserves top-level and project-level 'live' when liveResponseStreaming is true", () => {
    const settings: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      responseStreamingMode: "live",
      projectSettingsOverrides: {
        [PROJECT_LIVE]: { responseStreamingMode: "live", defaultAutoPull: true },
        [PROJECT_TURN]: { responseStreamingMode: "turn" },
      },
    };

    const redacted = ServerSettingsModule.redactServerSettingsForClient(settings, {
      secretReferences: true,
      httpUsageLimitSources: true,
      liveResponseStreaming: true,
    });
    expect(redacted.responseStreamingMode).toBe("live");
    expect(redacted.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode).toBe("live");
    expect(redacted.projectSettingsOverrides[PROJECT_TURN]?.responseStreamingMode).toBe("turn");
  });
});

describe("readSettingsClient liveResponseStreaming parsing", () => {
  it("parses official T3 Code 2.4.0, legacy, and Evie client capability URLs", () => {
    expect(readSettingsClient(OFFICIAL_T3_MOBILE_2_4_0_URL)).toEqual({
      secretReferences: true,
      httpUsageLimitSources: true,
      liveResponseStreaming: false,
    });
    expect(readSettingsClient(new URL("wss://host.test/ws?orchestrationProtocol=2"))).toEqual({
      secretReferences: false,
      httpUsageLimitSources: false,
      liveResponseStreaming: false,
    });
    expect(readSettingsClient(EVIE_CLIENT_URL)).toEqual({
      secretReferences: true,
      httpUsageLimitSources: true,
      liveResponseStreaming: true,
    });
  });
});

describe("withEchoedDowngradedLiveStreaming patch protection", () => {
  const current: ServerSettings = {
    ...DEFAULT_SERVER_SETTINGS,
    responseStreamingMode: "live",
    projectSettingsOverrides: {
      [PROJECT_LIVE]: { responseStreamingMode: "live", defaultAutoPull: false },
      [PROJECT_PARAGRAPH]: { responseStreamingMode: "paragraph", defaultAutoPull: false },
    },
  };

  it("preserves a project's 'live' override when a non-capable client echoes 'paragraph' while editing another key", () => {
    const olderClient = { secretReferences: true, liveResponseStreaming: false };
    const patch = {
      projectSettingsOverrides: {
        [PROJECT_LIVE]: { responseStreamingMode: "paragraph" as const, defaultAutoPull: true },
        [PROJECT_PARAGRAPH]: { responseStreamingMode: "paragraph" as const, defaultAutoPull: true },
      },
    };

    const effective = ServerSettingsModule.withEchoedDowngradedLiveStreaming(
      current,
      patch,
      olderClient,
    );
    expect(effective.projectSettingsOverrides?.[PROJECT_LIVE]).toEqual({
      responseStreamingMode: "live",
      defaultAutoPull: true,
    });
    expect(effective.projectSettingsOverrides?.[PROJECT_PARAGRAPH]).toEqual({
      responseStreamingMode: "paragraph",
      defaultAutoPull: true,
    });
  });

  it("allows non-capable clients to switch to 'turn' or clear the override, and capable clients to switch to 'paragraph'", () => {
    const olderClient = { secretReferences: true, liveResponseStreaming: false };
    const evieClient = { secretReferences: true, liveResponseStreaming: true };

    const switchToTurn = {
      projectSettingsOverrides: {
        [PROJECT_LIVE]: { responseStreamingMode: "turn" as const, defaultAutoPull: false },
      },
    };
    expect(
      ServerSettingsModule.withEchoedDowngradedLiveStreaming(current, switchToTurn, olderClient),
    ).toBe(switchToTurn);

    const clearOverride = {
      projectSettingsOverrides: {
        [PROJECT_LIVE]: { defaultAutoPull: true },
      },
    };
    expect(
      ServerSettingsModule.withEchoedDowngradedLiveStreaming(current, clearOverride, olderClient),
    ).toBe(clearOverride);

    const removeProject = {
      projectSettingsOverrides: {
        [PROJECT_LIVE]: null,
      },
    };
    expect(
      ServerSettingsModule.withEchoedDowngradedLiveStreaming(current, removeProject, olderClient),
    ).toBe(removeProject);

    const evieDowngrade = {
      projectSettingsOverrides: {
        [PROJECT_LIVE]: { responseStreamingMode: "paragraph" as const, defaultAutoPull: false },
      },
    };
    expect(
      ServerSettingsModule.withEchoedDowngradedLiveStreaming(current, evieDowngrade, evieClient),
    ).toBe(evieDowngrade);
  });
});

const layerUnusedConfigRpcServices = Layer.mergeAll(
  Layer.succeed(BuiltInDrivers.SourceControlDrivers, BuiltInDrivers.fromInstances([])),
  Layer.mock(DocumentText.DocumentText)({}),
  Layer.mock(ServerSecretStore.ServerSecretStore)({}),
  Layer.mock(SecretCheck.SecretCheck)({}),
  Layer.mock(WorkspacePaths.WorkspacePaths)({}),
  Layer.mock(TraceDiagnostics.TraceDiagnostics)({}),
  Layer.mock(TriageService.TriageService)({}),
  Layer.mock(TextGenerators.TextGenerators)({}),
  Layer.mock(ProjectFaviconResolver.ProjectFaviconResolver)({}),
  Layer.mock(ProjectEnrichment.ProjectEnrichmentService)({}),
  Layer.mock(AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator)({}),
  Layer.mock(AcpRegistrySupport.AcpRegistryCatalog)({}),
  Layer.mock(AcpRegistrySessions.AcpRegistrySessions)({}),
  Layer.mock(AgentSessionImporter.AgentSessionImporter)({}),
  Layer.mock(AgentSessionScanner.AgentSessionScanner)({}),
  layerTestAnalytics,
  Layer.mock(AntigravityInstallation.AntigravityInstallation)({
    managedDirectory: "/unused",
    supported: false,
  }),
  Layer.mock(BackgroundPolicy.BackgroundPolicy)({
    removeRpcClient: () => Effect.void,
  }),
  Layer.mock(CheckpointDiffQuery.CheckpointDiffQuery)({}),
  Layer.mock(CheckpointStore.CheckpointStore)({}),
  Layer.mock(NativeChildWorkQuery.NativeChildWorkQuery)({}),
  Layer.mock(CommandOutputHub.CommandOutputHub)({}),
  ThreadViewers.layer,
  Layer.mock(CodexInstallation.CodexInstallation)({ managedDirectory: "/unused" }),
  Layer.mock(DeviceService.DeviceService)({}),
  Layer.mock(EnvironmentTheme.EnvironmentThemeService)({}),
  Layer.mock(GitWorkflowService.GitWorkflowService)({}),
  Layer.mock(HostResources.HostResources)({}),
  Layer.mock(AgentMcpServers.AgentMcpServers)({}),
  FetchHttpClient.layer,
  Layer.mock(McpAppRequests.McpAppRequests)({}),
  Layer.mock(McpSignIn.McpSignIn)({}),
  Layer.mock(ModelManifest.ModelManifest)({}),
  Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({
    eventLogId: "live-stream-test",
    holdsCursor: () => true,
  }),
  Layer.mock(Orchestrator.OrchestratorV2)({}),
  Layer.mock(OtlpEndpointCheck.OtlpEndpointCheck)({}),
  Layer.mock(PairingGrantStore.PairingGrantStore)({}),
  Layer.mock(PeerLinks.PeerLinks)({}),
  Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
  Layer.mock(PeerThreadRelay.PeerThreadRelay)({}),
  Layer.mock(PeerClientPairing.PeerClientPairing)({}),
  Layer.mock(ThreadHandoff.ThreadHandoff)({}),
  Layer.mock(PortScanner.PortDiscovery)({ trackAgent: () => () => undefined }),
  Layer.mock(PreviewManager.PreviewManager)({}),
  Layer.mock(ProcessDiagnostics.ProcessDiagnostics)({}),
  Layer.mock(ProcessResourceMonitor.ProcessResourceMonitor)({}),
  Layer.mock(ProjectCloneTracker.ProjectCloneTracker)({}),
  Layer.mock(ProjectService.ProjectService)({}),
  Layer.mock(ProjectSetupScriptRunner.ProjectSetupScriptRunner)({}),
  Layer.mock(ProjectStore.ProjectStoreV2)({}),
  Layer.mock(ProviderAuthService.ProviderAuthService)({}),
  Layer.mock(ProviderInstallation.ProviderInstallation)({}),
  Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({}),
  Layer.mock(ProviderLatestVersions.ProviderLatestVersions)({}),
  Layer.mock(ProviderMaintenanceRunner.ProviderMaintenanceRunner)({}),
  Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({}),
  Layer.mock(PullRequestReviewGuideService.PullRequestReviewGuideService)({}),
  Layer.mock(PullRequestService.PullRequestService)({
    pollsChecks: () => false,
  }),
  Layer.mock(IssueService.IssueService)({}),
  Layer.mock(ThreadIssueService.ThreadIssueService)({}),
  Layer.mock(IssueTrackerConnections.IssueTrackerConnections)({}),
  Layer.mock(PullRequestSyncReactor.PullRequestSyncReactor)({}),
  Layer.mock(RelayClient.RelayClient)({}),
  Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
  Layer.mock(ResourceTelemetry.ResourceTelemetry)({}),
  Layer.mock(ReviewService.ReviewService)({}),
  Layer.mock(ScheduledTasks.ScheduledTaskService)({}),
  Layer.succeed(Workflows.Workflows, Workflows.disabled),
  Layer.mock(WorkflowRuntime.WorkflowDefinitions)({}),
  Layer.mock(SecretRequests.SecretRequests)({}),
  Layer.mock(FeedbackStore.FeedbackStore)({}),
  Layer.mock(SecretResolver.SecretResolver)({}),
  Layer.mock(GuestShareService.GuestShareService)({}),
  Layer.mock(HomeWidgets.HomeWidgetService)({}),
  Layer.mock(McpProviderSessions.McpProviderSessions)({}),
  Layer.mock(ServerLifecycleEvents.ServerLifecycleEvents)({}),
  Layer.mock(ServerRuntimeStartup.ServerRuntimeStartup)({}),
  Layer.mock(ServerSelfUpdate.ServerSelfUpdate)({}),
  ServerSelfUpdate.layerRefusedUpdates,
  Layer.mock(NpmRelease.NpmRelease)({}),
  Layer.mock(SessionStore.SessionStore)({
    cookieName: "live-stream-test",
    legacyCookieName: undefined,
  }),
  Layer.mock(SourceControlDiscovery.SourceControlDiscovery)({}),
  Layer.mock(SourceControlRepositoryService.SourceControlRepositoryService)({}),
  Layer.mock(SourceControlSignIn.SourceControlSignIn)({}),
  Layer.mock(StorageCleanup.StorageCleanup)({}),
  Layer.mock(DatabaseStorage.DatabaseStorage)({}),
  Layer.mock(TerminalManager.TerminalManager)({}),
  Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
  Layer.mock(ThreadManagement.ThreadManagementService)({}),
  Layer.mock(ThreadSearch.ThreadSearch)({}),
  Layer.mock(UsageService.UsageService)({}),
  Layer.mock(VcsProvisioningService.VcsProvisioningService)({}),
  Layer.mock(VcsStatusBroadcaster.VcsStatusBroadcaster)({}),
  Layer.mock(WorkspaceEntries.WorkspaceEntries)({}),
  Layer.mock(WorkspaceFolders.WorkspaceFolders)({}),
  Layer.mock(TaskFolders.TaskFolders)({}),
  Layer.mock(ThreadWorktreeRestore)({}),
  Layer.mock(LayoutCommandApprovalWrites.LayoutCommandApprovalWrites)({}),
  Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({}),
  Layer.mock(WorktreeSetupTracker.WorktreeSetupTracker)({}),
  Layer.mock(WrappedService.WrappedService)({}),
  FeatureFlags.layerTest(),
);

const layerConfigSources = Layer.mergeAll(
  Keybindings.layer,
  AssetSigner.layer.pipe(Layer.provide(ServerSecretStore.layer)),
  WorkspacePreviewRevisions.layer,
  ServerSettingsModule.layer.pipe(
    Layer.provide(Layer.merge(ServerSecretStore.layer, ManagedPolicy.layerTest())),
  ),
).pipe(
  Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
  Layer.provideMerge(
    Layer.fresh(
      ServerConfigModule.layerTest(process.cwd(), { prefix: "evie-live-streaming-cap-test-" }),
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.effect(
  "WS RPCs downgrade 'live' to 'paragraph' for official T3 Code 2.4.0 clients while preserving 'live' for Evie clients and across older-client project edits",
  () =>
    Effect.gen(function* () {
      const settingsService = yield* ServerSettingsModule.ServerSettingsService;
      const keybindings = yield* Keybindings.Keybindings;
      const serverBrowser = yield* ServerBrowser.ServerBrowser;

      yield* settingsService.updateSettings({
        responseStreamingMode: "live",
        projectSettingsOverrides: {
          [PROJECT_LIVE]: { responseStreamingMode: "live", defaultAutoPull: false },
          [PROJECT_TURN]: { responseStreamingMode: "turn" },
        },
      });

      const makeClientSession = (url: URL, sessionTag: string) =>
        Effect.gen(function* () {
          const settingsSubscribed = yield* Deferred.make<void>();
          const streamEvents = yield* Queue.unbounded<ServerConfigStreamEvent>();
          const unaryResults = yield* Queue.unbounded<unknown>();
          const services = Layer.mergeAll(
            layerUnusedConfigRpcServices,
            Layer.mock(ExternalLauncher.ExternalLauncher)({
              resolveAvailableEditors: () => Effect.succeed(["file-manager"] as const),
              resolveSettledAvailableEditors: () => Effect.succeed(["file-manager"] as const),
              resolveFileManagerRevealKind: () => Effect.succeed("file-explorer"),
              resolveSettledFileManagerRevealKind: () => Effect.succeed("file-explorer"),
            }),
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed([]),
              streamChanges: Stream.never,
            }),
            Layer.mock(UsageLimitSources.UsageLimitSources)({ streamChanges: Stream.make([]) }),
            Layer.mock(RemoteOpenTargets.RemoteOpenTargets)({
              resolveTargets: () => Effect.succeed([]),
              resolveSettledTargets: () => Effect.succeed([]),
            }),
            Layer.mock(DirectEndpoints.DirectEndpoints)({
              subscribeChanges: Effect.succeed(Stream.empty),
              resolveAvailable: () => Effect.succeed([]),
              resolve: () => Effect.succeed([]),
            }),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              scratchRoot: Effect.succeedNone,
              settledScratchRoot: Effect.succeedNone,
              namedProjectsRoot: process.cwd(),
            }),
            Layer.mock(ThreadWorkspaceService.ThreadWorkspaceService)({}),
            Layer.mock(ServerEnvironment.ServerEnvironment)({
              getDescriptor: Effect.succeed({
                environmentId: EnvironmentId.make("evie-test"),
                label: "Evie test",
                platform: { os: "darwin", arch: "arm64" },
                serverVersion: "0.1.14",
                capabilities: { repositoryIdentity: false },
              }),
            }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              getDescriptor: () =>
                Effect.succeed({
                  policy: "loopback-browser",
                  bootstrapMethods: [],
                  sessionMethods: ["browser-session-cookie"],
                  sessionCookieName: "evie-test-session",
                }),
            }),
            Layer.succeed(Keybindings.Keybindings, keybindings),
            Layer.succeed(ServerSettingsModule.ServerSettingsService, {
              ...settingsService,
              subscribeChanges: settingsService.subscribeChanges.pipe(
                Effect.tap(() => Deferred.succeed(settingsSubscribed, undefined)),
              ),
            }),
          );

          const server = yield* RpcServer.makeNoSerialization(WsRpcGroup, {
            ...WS_RPC_SERVER_OPTIONS,
            onFromServer: (response) => {
              if (response._tag === "Chunk") {
                return Effect.forEach(
                  response.values,
                  (event) => Queue.offer(streamEvents, event as ServerConfigStreamEvent),
                  { discard: true },
                );
              }
              if (response._tag === "Exit") {
                if (response.exit._tag === "Success") {
                  return Queue.offer(unaryResults, response.exit.value).pipe(Effect.asVoid);
                }
                return Effect.die(response.exit.cause);
              }
              return Effect.void;
            },
          }).pipe(
            Effect.provide(
              layerWsRpc(
                {
                  sessionId: AuthSessionId.make(sessionTag),
                  subject: sessionTag,
                  method: "browser-session-cookie",
                  scopes: [AuthOrchestrationReadScope, AuthSettingsWriteScope],
                },
                {},
                serverBrowser,
                () => Effect.void,
                readSettingsClient(url),
              ).pipe(
                Layer.merge(
                  RpcAuthorization.layer([AuthOrchestrationReadScope, AuthSettingsWriteScope]),
                ),
                Layer.provide(services),
              ),
            ),
          );

          const subscribeId = RpcMessage.RequestId(`sub-${sessionTag}`);
          const acknowledge = server.write(0, { _tag: "Ack", requestId: subscribeId });
          yield* server.write(0, {
            _tag: "Request",
            id: subscribeId,
            tag: WS_METHODS.subscribeServerConfig,
            payload: { omitKeybindings: true },
            headers: Headers.empty,
          });
          yield* Deferred.await(settingsSubscribed);

          const takeNextOfType = <T extends ServerConfigStreamEvent["type"]>(type: T) =>
            Effect.gen(function* () {
              while (true) {
                const event = yield* Queue.take(streamEvents);
                yield* acknowledge;
                if (event.type === type) {
                  return event as Extract<ServerConfigStreamEvent, { type: T }>;
                }
              }
            });

          type ServerRequestMessage = Extract<
            Parameters<typeof server.write>[1],
            { readonly _tag: "Request" }
          >;
          const callUnary = <T>(
            request: Pick<ServerRequestMessage, "tag" | "payload"> & { readonly id: string },
          ) =>
            Effect.gen(function* () {
              yield* server.write(0, {
                _tag: "Request",
                id: RpcMessage.RequestId(request.id),
                tag: request.tag,
                payload: request.payload,
                headers: Headers.empty,
              } as ServerRequestMessage);
              return (yield* Queue.take(unaryResults)) as T;
            });

          const close = server.write(0, {
            _tag: "Interrupt",
            requestId: subscribeId,
            interruptors: [],
          });

          return { takeNextOfType, callUnary, close };
        });

      const officialClient = yield* makeClientSession(OFFICIAL_T3_MOBILE_2_4_0_URL, "ios-2-4-0");
      const evieClient = yield* makeClientSession(EVIE_CLIENT_URL, "evie-desktop");

      // 1. Initial subscribeServerConfig snapshot
      const officialSnapshot = yield* officialClient.takeNextOfType("snapshot");
      const evieSnapshot = yield* evieClient.takeNextOfType("snapshot");

      assert.equal(officialSnapshot.config.settings.responseStreamingMode, "paragraph");
      assert.equal(
        officialSnapshot.config.settings.projectSettingsOverrides[PROJECT_LIVE]
          ?.responseStreamingMode,
        "paragraph",
      );
      assert.equal(
        officialSnapshot.config.settings.projectSettingsOverrides[PROJECT_TURN]
          ?.responseStreamingMode,
        "turn",
      );
      decodeOfficialUpstreamStreaming(officialSnapshot.config.settings);

      assert.equal(evieSnapshot.config.settings.responseStreamingMode, "live");
      assert.equal(
        evieSnapshot.config.settings.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode,
        "live",
      );
      assert.equal(
        evieSnapshot.config.settings.projectSettingsOverrides[PROJECT_TURN]?.responseStreamingMode,
        "turn",
      );

      // 2. Live settingsUpdated stream event
      yield* settingsService.updateSettings({ defaultAutoPull: true });
      const officialUpdated = yield* officialClient.takeNextOfType("settingsUpdated");
      const evieUpdated = yield* evieClient.takeNextOfType("settingsUpdated");

      assert.equal(officialUpdated.payload.settings.responseStreamingMode, "paragraph");
      assert.equal(
        officialUpdated.payload.settings.projectSettingsOverrides[PROJECT_LIVE]
          ?.responseStreamingMode,
        "paragraph",
      );
      decodeOfficialUpstreamStreaming(officialUpdated.payload.settings);

      assert.equal(evieUpdated.payload.settings.responseStreamingMode, "live");
      assert.equal(
        evieUpdated.payload.settings.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode,
        "live",
      );

      // 3. Official client edits an unrelated per-project setting and echoes whole-entry "paragraph"
      const officialAfterEdit = yield* officialClient.callUnary<ServerSettings>({
        id: "update-proj-live",
        tag: WS_METHODS.serverUpdateSettings,
        payload: {
          patch: {
            projectSettingsOverrides: {
              [PROJECT_LIVE]: { responseStreamingMode: "paragraph", defaultAutoPull: true },
            },
          },
        },
      });
      assert.equal(
        officialAfterEdit.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode,
        "paragraph",
      );
      assert.equal(officialAfterEdit.projectSettingsOverrides[PROJECT_LIVE]?.defaultAutoPull, true);
      decodeOfficialUpstreamStreaming(officialAfterEdit);

      // Evie client and persisted server settings still retain "live" for PROJECT_LIVE!
      const evieAfterOfficialEdit = yield* evieClient.takeNextOfType("settingsUpdated");
      assert.equal(
        evieAfterOfficialEdit.payload.settings.projectSettingsOverrides[PROJECT_LIVE]
          ?.responseStreamingMode,
        "live",
      );
      assert.equal(
        evieAfterOfficialEdit.payload.settings.projectSettingsOverrides[PROJECT_LIVE]
          ?.defaultAutoPull,
        true,
      );

      const evieSettings = yield* evieClient.callUnary<ServerSettings>({
        id: "get-settings-evie",
        tag: WS_METHODS.serverGetSettings,
        payload: {},
      });
      assert.equal(evieSettings.responseStreamingMode, "live");
      assert.equal(
        evieSettings.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode,
        "live",
      );

      // 4. serverGetConfig returns downgraded settings to official client and live to Evie client
      const officialConfig = yield* officialClient.callUnary<{ readonly settings: ServerSettings }>(
        {
          id: "get-config-official",
          tag: WS_METHODS.serverGetConfig,
          payload: {},
        },
      );
      assert.equal(officialConfig.settings.responseStreamingMode, "paragraph");
      assert.equal(
        officialConfig.settings.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode,
        "paragraph",
      );
      decodeOfficialUpstreamStreaming(officialConfig.settings);

      const evieConfig = yield* evieClient.callUnary<{ readonly settings: ServerSettings }>({
        id: "get-config-evie",
        tag: WS_METHODS.serverGetConfig,
        payload: {},
      });
      assert.equal(evieConfig.settings.responseStreamingMode, "live");
      assert.equal(
        evieConfig.settings.projectSettingsOverrides[PROJECT_LIVE]?.responseStreamingMode,
        "live",
      );

      yield* officialClient.close;
      yield* evieClient.close;
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.fresh(layerConfigSources),
          Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({}),
          Layer.mock(ServerBrowser.ServerBrowser)({}),
        ),
      ),
    ),
);
