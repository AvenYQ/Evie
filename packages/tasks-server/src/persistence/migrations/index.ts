import { UpdateDefaultFirstMessageEventsPromptsMigration } from "./032_UpdateDefaultFirstMessageEventsPrompts.ts";
import { BotAppearanceMigration } from "./034_BotAppearance.ts";
import { BotMemoryProposalsMigration } from "./035_BotMemoryProposals.ts";
import { BotMemoryOwnerMigration } from "./036_BotMemoryOwner.ts";
import { TaskThreadSeenMigration } from "./037_TaskThreadSeen.ts";
import { BotOneProjectMigration } from "./038_BotOneProject.ts";
import { TaskListSettingsMigration } from "./039_TaskListSettings.ts";
import { DropOrphanTaskEventsMigration } from "./040_DropOrphanTaskEvents.ts";
import { TaskAgentArchiveMigration } from "./041_TaskAgentArchive.ts";
import { ActiveTaskListIndexMigration } from "./042_ActiveTaskListIndex.ts";
import { TaskWorkflowVersionMigration } from "./043_TaskWorkflowVersion.ts";
import { InstructionUpdatesMigration } from "./044_InstructionUpdates.ts";
import { BotMemoryModeMigration } from "./045_BotMemoryMode.ts";
import { BotMentionsMigration } from "./046_BotMentions.ts";
import { TaskReviewRejectionsMigration } from "./047_TaskReviewRejections.ts";
import { BotPrivateWorkspacesMigration } from "./048_BotPrivateWorkspaces.ts";
import { PerformanceIndexesMigration } from "./049_PerformanceIndexes.ts";
import { BotSubagentThreadsMigration } from "./050_BotSubagentThreads.ts";
import { EvieWorkspaceStateMigration } from "./051_EvieWorkspaceState.ts";
import { BotMemoryProposalQuotesMigration } from "./052_BotMemoryProposalQuotes.ts";
import { BotRoomsMigration } from "./053_BotRooms.ts";
import { BotRoomAutoContinueMigration } from "./054_BotRoomAutoContinue.ts";
import { BotMemoryScopesMigration } from "./055_BotMemoryScopes.ts";
import { BotRoomLeadFirstMigration } from "./056_BotRoomLeadFirst.ts";
import { BotRoomFastChatAndRecoveryMigration } from "./057_BotRoomFastChatAndRecovery.ts";
import { BotRoomWorkLedgerMigration } from "./058_BotRoomWorkLedger.ts";
import { BotRoomFastChatDefaultOffMigration } from "./059_BotRoomFastChatDefaultOff.ts";
import { TasksNewestFirstMigration } from "./031_TasksNewestFirst.ts";
import { BotsMigration } from "./033_Bots.ts";
import { UpdateDefaultFeedOrderPromptsMigration } from "./030_UpdateDefaultFeedOrderPrompts.ts";
import { UpdateDefaultQueueStatePromptsMigration } from "./029_UpdateDefaultQueueStatePrompts.ts";
import { UpdateDefaultBatchCreatePromptsMigration } from "./028_UpdateDefaultBatchCreatePrompts.ts";
import { UpdateDefaultBlockedReleasePromptsMigration } from "./027_UpdateDefaultBlockedReleasePrompts.ts";
import { UpdateDefaultRunStartPromptsMigration } from "./026_UpdateDefaultRunStartPrompts.ts";
import { UpdateDefaultQueuePromptsMigration } from "./025_UpdateDefaultQueuePrompts.ts";
import { TaskAutomationRankMigration } from "./024_TaskAutomationRank.ts";
import { TaskScheduleRemindersMigration } from "./023_TaskScheduleReminders.ts";
import { TaskSettingsMigration } from "./022_TaskSettings.ts";
import { TaskScheduleEntriesMigration } from "./021_TaskScheduleEntries.ts";
import { TaskAudienceAndKindMigration } from "./020_TaskAudienceAndKind.ts";
import { TaskArchiveMigration } from "./019_TaskArchive.ts";
import { TaskSourceWakeBatchesMigration } from "./018_TaskSourceWakeBatches.ts";
import { TaskAgentRunSourceWakeMigration } from "./017_TaskAgentRunSourceWake.ts";
import { ProjectTaskPromptsMigration } from "./016_ProjectTaskPrompts.ts";
import { UpdateDefaultTaskPromptsMigration } from "./015_UpdateDefaultTaskPrompts.ts";
import { TaskPromptSettingsHistoryMigration } from "./014_TaskPromptSettingsHistory.ts";
import { TaskAgentRunContinuationMigration } from "./013_TaskAgentRunContinuation.ts";
import { TaskTriggerSemanticsMigration } from "./012_TaskTriggerSemantics.ts";
import { TaskOriginsMigration } from "./011_TaskOrigins.ts";
import { NarrowTaskListRevisionMigration } from "./010_NarrowTaskListRevision.ts";
import { TaskListRevisionMigration } from "./009_TaskListRevision.ts";
import { CreateTaskStorageMigration } from "./001_CreateTaskStorage.ts";
import { CreateTaskAgentStorageMigration } from "./002_CreateTaskAgentStorage.ts";
import { ImportLegacyTaskAgentsMigration } from "./003_ImportLegacyTaskAgents.ts";
import { CreateTaskAutomationStorageMigration } from "./004_CreateTaskAutomationStorage.ts";
import { BackfillTaskAgentThreadVisibilityMigration } from "./005_BackfillTaskAgentThreadVisibility.ts";
import { AddTaskOutputMigration } from "./006_AddTaskOutput.ts";
import { CreateTaskPromptSettingsMigration } from "./007_CreateTaskPromptSettings.ts";
import { AddGlobalTaskRankMigration } from "./008_AddGlobalTaskRank.ts";

const TASK_MIGRATION_OWNER_ID = "evie.tasks" as const;
const TASK_MIGRATION_NAMESPACE = "evie.tasks" as const;

export const TASK_MIGRATION_CONTRIBUTION = {
  ownerId: TASK_MIGRATION_OWNER_ID,
  namespace: TASK_MIGRATION_NAMESPACE,
  migrations: [
    {
      version: 1,
      name: "CreateTaskStorage",
      run: CreateTaskStorageMigration,
    },
    {
      version: 2,
      name: "CreateTaskAgentStorage",
      run: CreateTaskAgentStorageMigration,
    },
    {
      version: 3,
      name: "ImportLegacyTaskAgents",
      run: ImportLegacyTaskAgentsMigration,
    },
    {
      version: 4,
      name: "CreateTaskAutomationStorage",
      run: CreateTaskAutomationStorageMigration,
    },
    {
      version: 5,
      name: "BackfillTaskAgentThreadVisibility",
      run: BackfillTaskAgentThreadVisibilityMigration,
    },
    {
      version: 6,
      name: "AddTaskOutput",
      run: AddTaskOutputMigration,
    },
    {
      version: 7,
      name: "CreateTaskPromptSettings",
      run: CreateTaskPromptSettingsMigration,
    },
    {
      version: 8,
      name: "AddGlobalTaskRank",
      run: AddGlobalTaskRankMigration,
    },
    { version: 9, name: "TaskListRevision", run: TaskListRevisionMigration },
    { version: 10, name: "NarrowTaskListRevision", run: NarrowTaskListRevisionMigration },
    { version: 11, name: "TaskOrigins", run: TaskOriginsMigration },
    { version: 12, name: "TaskTriggerSemantics", run: TaskTriggerSemanticsMigration },
    { version: 13, name: "TaskAgentRunContinuation", run: TaskAgentRunContinuationMigration },
    { version: 14, name: "TaskPromptSettingsHistory", run: TaskPromptSettingsHistoryMigration },
    { version: 15, name: "UpdateDefaultTaskPrompts", run: UpdateDefaultTaskPromptsMigration },
    { version: 16, name: "ProjectTaskPrompts", run: ProjectTaskPromptsMigration },
    { version: 17, name: "TaskAgentRunSourceWake", run: TaskAgentRunSourceWakeMigration },
    { version: 18, name: "TaskSourceWakeBatches", run: TaskSourceWakeBatchesMigration },
    { version: 19, name: "TaskArchive", run: TaskArchiveMigration },
    { version: 20, name: "TaskAudienceAndKind", run: TaskAudienceAndKindMigration },
    { version: 21, name: "TaskScheduleEntries", run: TaskScheduleEntriesMigration },
    { version: 22, name: "TaskSettings", run: TaskSettingsMigration },
    { version: 23, name: "TaskScheduleReminders", run: TaskScheduleRemindersMigration },
    { version: 24, name: "TaskAutomationRank", run: TaskAutomationRankMigration },
    { version: 25, name: "UpdateDefaultQueuePrompts", run: UpdateDefaultQueuePromptsMigration },
    {
      version: 26,
      name: "UpdateDefaultRunStartPrompts",
      run: UpdateDefaultRunStartPromptsMigration,
    },
    {
      version: 27,
      name: "UpdateDefaultBlockedReleasePrompts",
      run: UpdateDefaultBlockedReleasePromptsMigration,
    },
    {
      version: 28,
      name: "UpdateDefaultBatchCreatePrompts",
      run: UpdateDefaultBatchCreatePromptsMigration,
    },
    {
      version: 29,
      name: "UpdateDefaultQueueStatePrompts",
      run: UpdateDefaultQueueStatePromptsMigration,
    },
    {
      version: 30,
      name: "UpdateDefaultFeedOrderPrompts",
      run: UpdateDefaultFeedOrderPromptsMigration,
    },
    { version: 31, name: "TasksNewestFirst", run: TasksNewestFirstMigration },
    {
      version: 32,
      name: "UpdateDefaultFirstMessageEventsPrompts",
      run: UpdateDefaultFirstMessageEventsPromptsMigration,
    },
    { version: 33, name: "Bots", run: BotsMigration },
    { version: 34, name: "BotAppearance", run: BotAppearanceMigration },
    { version: 35, name: "BotMemoryProposals", run: BotMemoryProposalsMigration },
    { version: 36, name: "BotMemoryOwner", run: BotMemoryOwnerMigration },
    { version: 37, name: "TaskThreadSeen", run: TaskThreadSeenMigration },
    { version: 38, name: "BotOneProject", run: BotOneProjectMigration },
    { version: 39, name: "TaskListSettings", run: TaskListSettingsMigration },
    { version: 40, name: "DropOrphanTaskEvents", run: DropOrphanTaskEventsMigration },
    { version: 41, name: "TaskAgentArchive", run: TaskAgentArchiveMigration },
    { version: 42, name: "ActiveTaskListIndex", run: ActiveTaskListIndexMigration },
    { version: 43, name: "TaskWorkflowVersion", run: TaskWorkflowVersionMigration },
    { version: 44, name: "InstructionUpdates", run: InstructionUpdatesMigration },
    { version: 45, name: "BotMemoryMode", run: BotMemoryModeMigration },
    { version: 46, name: "BotMentions", run: BotMentionsMigration },
    { version: 47, name: "TaskReviewRejections", run: TaskReviewRejectionsMigration },
    { version: 48, name: "BotPrivateWorkspaces", run: BotPrivateWorkspacesMigration },
    { version: 49, name: "PerformanceIndexes", run: PerformanceIndexesMigration },
    { version: 50, name: "BotSubagentThreads", run: BotSubagentThreadsMigration },
    { version: 51, name: "EvieWorkspaceState", run: EvieWorkspaceStateMigration },
    { version: 52, name: "BotMemoryProposalQuotes", run: BotMemoryProposalQuotesMigration },
    { version: 53, name: "BotRooms", run: BotRoomsMigration },
    { version: 54, name: "BotRoomAutoContinue", run: BotRoomAutoContinueMigration },
    { version: 55, name: "BotMemoryScopes", run: BotMemoryScopesMigration },
    { version: 56, name: "BotRoomLeadFirst", run: BotRoomLeadFirstMigration },
    {
      version: 57,
      name: "BotRoomFastChatAndRecovery",
      run: BotRoomFastChatAndRecoveryMigration,
    },
    {
      version: 58,
      name: "BotRoomWorkLedger",
      run: BotRoomWorkLedgerMigration,
    },
    {
      version: 59,
      name: "BotRoomFastChatDefaultOff",
      run: BotRoomFastChatDefaultOffMigration,
    },
  ],
} as const;
