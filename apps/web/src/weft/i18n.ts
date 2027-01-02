/* oxlint-disable t3code/no-untranslated-copy -- Weft local multi-locale i18n catalog synced with runtime locale. */
import { useLocale } from "gt-react";

export interface WeftMessages {
  readonly current: string;
  readonly resetsIn: (duration: string) => string;
  readonly remaining: string;
  readonly usedPercent: (percent: number) => string;
  readonly lastDay: string;
  readonly last30Days: string;
  readonly todayEst: string;
  readonly resetCredits: string;
  readonly resetCreditsCount: (count: number) => string;
  readonly tokenActivity: string;
  readonly allDominant: string;
  readonly currentAgent: string;
  readonly noActivity: string;
  readonly recentWeeks: (weeks: number) => string;
  readonly dominantLabel: (provider: string) => string;
  // Sidebar device groups
  readonly primaryDeviceBadge: string;
  readonly otherDevicesHeading: string;
  readonly deviceOnline: string;
  readonly deviceOffline: string;
  readonly deviceConnecting: string;
  readonly deviceOutdated: string;
  readonly noProjectsOnDevice: string;
  readonly sidebarSingleProjectsHeading: string;
  readonly sidebarAddProject: string;
  readonly sidebarNewChatOnDevice: (deviceLabel: string) => string;
  readonly sidebarPinnedLabel: string;
  readonly sidebarChatsLabel: string;
  readonly sidebarSnoozedLabel: string;
  readonly sidebarSettledLabel: string;
  // Completed archive (/done)
  readonly doneTitle: string;
  readonly doneSearchPlaceholder: string;
  readonly doneEmptyTitle: string;
  readonly doneEmptyDesc: string;
  readonly doneRestoreAction: string;
  readonly doneCount: (count: number) => string;
  readonly doneLoadMore: (count: number) => string;
  readonly doneLoadingMore: string;
  readonly doneLoadFailedRetry: string;
  readonly overviewBucketDone: string;
  readonly doneStageModeSummary: string;
  readonly doneGroupToday: string;
  readonly doneGroupYesterday: string;
  readonly doneGroupThisWeek: string;
  readonly doneGroupEarlier: string;
  readonly doneSummaryTitle: string;
  readonly doneSummaryLoading: string;
  readonly doneSummaryGenerate: string;
  readonly doneSummaryRefresh: string;
  readonly doneSummaryEmpty: string;
  readonly doneSummaryNoModelHint: string;
  readonly doneOutputsTitle: string;
  readonly doneInitialPromptLabel: string;
  readonly doneFinalReplyLabel: string;
  readonly doneFollowUpPlaceholder: string;
  readonly doneKeyHint: string;
  readonly doneSettledNotice: (title: string) => string;
  readonly doneViewCompleted: string;
  readonly doneUndoSettle: string;
  // Workspace Overview (/overview)
  readonly overviewNavLabel: string;
  readonly overviewTitle: string;
  readonly overviewFilterActive: string;
  readonly overviewFilterAttention: string;
  readonly overviewFilterAllProjects: string;
  readonly overviewAllDevices: string;
  readonly overviewNeedsAttention: string;
  readonly overviewStatusApproval: string;
  readonly overviewStatusInput: string;
  readonly overviewStatusRequest: string;
  readonly overviewStatusFailed: string;
  readonly overviewStatusWorking: string;
  readonly overviewStatusUnread: string;
  readonly overviewStatusIdle: string;
  readonly overviewSummaryAttention: (count: number) => string;
  readonly overviewSummaryWorking: (count: number) => string;
  readonly overviewSummaryUnread: (count: number) => string;
  readonly overviewSummaryOpen: (count: number) => string;
  readonly overviewSummaryQuiet: string;
  readonly overviewAllQuietTitle: string;
  readonly overviewAllQuietDesc: string;
  readonly overviewNoAttentionTitle: string;
  readonly overviewNoAttentionDesc: string;
  readonly overviewViewAllProjects: string;
  readonly overviewOpenTodos: string;
  readonly overviewNewThread: string;
  readonly overviewShowMore: (count: number) => string;
  readonly overviewShowLess: string;
  readonly overviewNoActiveInProject: string;
  readonly overviewScratchProject: string;
  readonly overviewThreadCount: (count: number) => string;
  readonly overviewLayoutSplit: string;
  readonly overviewLayoutStream: string;
  readonly overviewLayoutProjects: string;
  readonly overviewBucketAll: string;
  readonly overviewBucketNeedsYou: string;
  readonly overviewBucketWorking: string;
  readonly overviewAllProjectsFilter: string;
  readonly overviewAllProvidersFilter: string;
  readonly overviewOtherProvider: string;
  readonly overviewClearFilters: string;
  readonly overviewNeedsYouEmptyTitle: string;
  readonly overviewNeedsYouEmptyDesc: string;
  readonly overviewWorkingEmptyTitle: string;
  readonly overviewWorkingEmptyDesc: string;
  readonly overviewGoToNeedsYou: string;
  readonly overviewGoToWorking: (count: number) => string;
  readonly overviewGroupAttention: string;
  readonly overviewGroupWorking: string;
  readonly overviewGroupDone: string;
  readonly overviewGroupOpen: string;
  readonly overviewActionStop: string;
  readonly overviewActionSettle: string;
  readonly overviewActionOpenFull: string;
  readonly overviewActionOpenSplit: string;
  readonly overviewActionSend: string;
  readonly overviewSteerMode: string;
  readonly overviewQueueMode: string;
  readonly overviewQuickInputWorking: string;
  readonly overviewQuickInputQueue: string;
  readonly overviewQuickInputIdle: string;
  readonly overviewSubagentCount: (count: number) => string;
  readonly overviewKeyHint: string;
  readonly overviewMultiQuestionInSplit: string;
  readonly overviewActSubagentApproval: string;
  readonly overviewActSubagentInput: string;
  readonly overviewActRateLimited: string;
  readonly overviewActRunFailed: string;
  readonly overviewActAwaitingApproval: string;
  readonly overviewActAwaitingInput: string;
  readonly overviewActGuestRequest: string;
  readonly overviewActSubagentsWorking: (count: number) => string;
  readonly overviewActWaitingDelegated: string;
  readonly overviewActWorking: string;
  readonly overviewActPlanReady: string;
  readonly overviewActFinishedTurn: string;
  readonly overviewActRunningCmd: (cmd: string) => string;
  readonly overviewActEditingFile: (name: string) => string;
  readonly overviewActSearchingPattern: (pattern: string) => string;
  readonly overviewActSearchingWorkspace: string;
  readonly overviewActSearchingWebQuery: (query: string) => string;
  readonly overviewActSearchingWeb: string;
  readonly overviewActSubagentProgress: (title: string) => string;
  readonly overviewActRunningTool: (tool: string) => string;
  readonly overviewActThinking: string;
  readonly overviewAgeNow: string;
  readonly overviewAgeMinutes: (count: number) => string;
  readonly overviewAgeHours: (count: number) => string;
  readonly overviewAgeDays: (count: number) => string;
  // Overview priority, decision card, and triage memory (#1, #2, #4)
  readonly overviewPriorityLabel: string;
  readonly overviewPriorityUrgent: string;
  readonly overviewPriorityHigh: string;
  readonly overviewPriorityMedium: string;
  readonly overviewPriorityLow: string;
  readonly overviewPriorityUrgentHint: string;
  readonly overviewPriorityResetAuto: string;
  readonly overviewPrioritySourceUser: string;
  readonly overviewPrioritySourceAi: string;
  readonly overviewPrioritySourceRule: string;
  readonly overviewPrioritySourceDefault: string;
  readonly overviewPriorityRememberProjectHigh: (project: string) => string;
  readonly overviewPriorityRememberProjectLow: (project: string) => string;
  readonly overviewStageModeCard: string;
  readonly overviewStageModeChat: string;
  readonly overviewCardEarlierMessages: (count: number) => string;
  readonly overviewCardExpandFullChat: string;
  readonly overviewCardBackToCard: string;
  readonly overviewCardLatestPromptLabel: string;
  readonly overviewCardFilesChanged: (count: number) => string;
  readonly overviewCardNoOutputYet: string;
  readonly overviewCardWorkingHeadline: string;
  readonly overviewCardWorkingPendingHint: string;
  readonly overviewCardWorkingStepsLabel: string;
  readonly overviewCardWorkingStreamLabel: string;
  readonly overviewCardApprovePrimary: string;
  readonly overviewCardDonePrimary: string;
  readonly overviewCardSnoozeAction: string;
  readonly overviewCardReplyAction: string;
  readonly overviewCardReplyPlaceholder: string;
  readonly overviewCardReplyAddImage: string;
  readonly overviewCardReplyRemoveImage: string;
  readonly overviewCardReplyPasteHint: string;
  readonly overviewCardDecisionPromptBadge: string;
  readonly overviewCardDecisionRecommended: string;
  readonly overviewCardDecisionCustomReply: string;
  readonly overviewCardDecisionChoosePrefix: (label: string) => string;
  readonly overviewCardDecisionYesAction: (action: string) => string;
  readonly overviewCardDecisionYesDefault: string;
  readonly overviewCardDecisionClarify: string;
  readonly overviewCardImageTooLarge: string;
  readonly overviewCardPlanBadge: string;
  readonly overviewCardErrorBadge: string;
  readonly overviewCardInsightPrefix: string;
  readonly overviewCardOpenDiff: string;
  readonly overviewTriageMemoryButton: string;
  readonly overviewTriageMemoryTitle: string;
  readonly overviewTriageAiToggleLabel: string;
  readonly overviewTriageAiReadyDesc: string;
  readonly overviewTriageAiPinnedDesc: (model: string) => string;
  readonly overviewTriageAiOfflineDesc: string;
  readonly overviewTriageModelLabel: string;
  readonly overviewTriageModelAuto: string;
  readonly overviewTriageModelAutoWithProvider: (provider: string) => string;
  readonly overviewTriageModelResetAuto: string;
  readonly overviewTriageModelSettingsLink: string;
  readonly overviewTriageModelNoProviders: string;
  readonly overviewTriageRescoreAction: string;
  readonly overviewTriageScoringBadge: string;
  readonly overviewTriageRulesHeading: string;
  readonly overviewTriageRuleKindCustom: string;
  readonly overviewTriageRuleKindKeyword: string;
  readonly overviewTriageRulePlaceholderCustom: string;
  readonly overviewTriageRulePlaceholderKeyword: string;
  readonly overviewTriageRuleAddAction: string;
  readonly overviewTriageRuleLearnedTag: string;
  readonly overviewTriageRuleEmpty: string;
  readonly overviewTriageFeedbackHeading: string;
  readonly overviewTriageFeedbackClear: string;
  readonly overviewTriageFeedbackEmpty: string;
  readonly overviewTriageProjectRuleLabel: (project: string, level: string) => string;
  readonly overviewStreamColAgent: string;
  readonly overviewStreamColTask: string;
  readonly overviewStreamColPriority: string;
  readonly overviewStreamColTime: string;
  readonly overviewKeyHintEnhanced: string;
  // Workspace Todos (/todos)
  readonly todosNavLabel: string;
  readonly todosTitle: string;
  readonly todosPlaceholder: string;
  readonly todosNotePlaceholder: string;
  readonly todosAddButton: string;
  readonly todosAddNoteToggle: string;
  readonly todosHideNoteToggle: string;
  readonly todosNoProject: string;
  readonly todosFilterOpen: (count: number) => string;
  readonly todosFilterCompleted: (count: number) => string;
  readonly todosGroupByTime: string;
  readonly todosGroupByProject: string;
  readonly todosClearCompleted: string;
  readonly todosStartThread: string;
  readonly todosOpenThread: string;
  readonly todosDelete: string;
  readonly todosEmptyTitle: string;
  readonly todosEmptyDesc: string;
  readonly todosCompletedEmpty: string;
  readonly todosUnassignedGroup: string;
  readonly todosLinkedBadge: string;
  // Visual document annotation (PPTX / PDF / Image / DOCX)
  readonly vaToggleLabel: string;
  readonly vaToggleActiveLabel: string;
  readonly vaToolSelect: string;
  readonly vaToolArrow: string;
  readonly vaToolRect: string;
  readonly vaToolBrush: string;
  readonly vaUndo: string;
  readonly vaRedo: string;
  readonly vaClearAll: string;
  readonly vaClearPage: string;
  readonly vaSendToModel: string;
  readonly vaSending: string;
  readonly vaAttachToInput: string;
  readonly vaCountSummary: (count: number, pages: number) => string;
  readonly vaCountSinglePage: (count: number) => string;
  readonly vaEmptyHint: string;
  readonly vaNotePlaceholder: string;
  readonly vaNoteHint: string;
  readonly vaNoteConfirm: string;
  readonly vaDeleteAnnotation: string;
  readonly vaLastRoundToggle: (count: number) => string;
  readonly vaLastRoundHide: string;
  readonly vaPageBadge: (kind: "slide" | "page" | "image", page: number) => string;
  readonly vaExportFailedTitle: string;
  readonly vaAttachmentCapWarning: (max: number, total: number) => string;
  readonly vaAttachedToast: (count: number) => string;
  readonly vaSentToast: (count: number, pages: number) => string;
  readonly vaReadOnlySendHint: string;
  // SnapShots tip & Away Recap
  readonly snapShotsTipBody: string;
  readonly snapShotsTipAction: string;
  readonly snapShotsTipDismiss: string;
  readonly overviewAwaySummary: (
    minutes: number,
    attention: number,
    done: number,
    working: number,
  ) => string;
  readonly overviewAwayDismiss: string;
  // Outputs & Sources panel
  readonly resourcesPanelTitle: string;
  readonly resourcesRefresh: string;
  readonly resourcesLoading: string;
  readonly resourcesEmpty: string;
  readonly resourcesModifiedFiles: string;
  readonly resourcesLocalUrls: string;
  readonly resourcesWebSources: string;
  readonly resourcesAttachments: string;
  readonly resourcesOpenDiff: string;
  readonly resourcesCopyPath: string;
  readonly resourcesCopied: string;
  readonly resourcesOpenUrl: string;
  // Quote-verified Todo extraction & server sync
  readonly todosExtractButton: string;
  readonly todosExtractTitle: string;
  readonly todosExtractPickThread: string;
  readonly todosExtractRun: string;
  readonly todosExtractRunning: string;
  readonly todosExtractEmpty: string;
  readonly todosExtractRejected: (count: number) => string;
  readonly todosExtractAdd: string;
  readonly todosSourceQuote: string;
  readonly todosOpenKanban: string;
  // Thread Recap card
  readonly recapButton: string;
  readonly recapLoading: string;
  readonly recapTitle: string;
  readonly recapNextAction: string;
  readonly recapDismiss: string;
  // Unified status dock
  readonly dockApproval: string;
  readonly dockApprovalCount: (count: number) => string;
  readonly dockInput: string;
  readonly dockBlocked: string;
  readonly dockPreparing: string;
  readonly dockThinking: string;
  readonly dockWorking: string;
  readonly dockWriting: string;
  readonly dockSubagents: (count: number) => string;
  readonly dockDone: string;
  readonly dockWorkedFor: (duration: string) => string;
  readonly dockExpand: string;
  readonly dockCollapse: string;
  readonly dockStop: string;
  readonly dockTaskProgress: string;
  readonly dockSubagentsSection: string;
  readonly dockInputPrevious: string;
  readonly dockInputNext: string;
  readonly dockInputSubmit: string;
  readonly dockInputSubmitting: string;
  readonly dockCustomAnswerPlaceholder: string;
  readonly dockTypeAnswerPlaceholder: string;
  readonly dockSelectedCount: (count: number) => string;
  readonly dockDismiss: string;
  readonly dockKeyTakeaway: string;
  readonly dockSmartRefined: string;
  readonly dockQuickOpen: string;
  readonly dockSuggestedReplies: string;
  readonly dockRecommended: string;
  readonly dockDeepAnalyze: string;
  readonly dockAnalyzing: string;
  readonly dockMoreActions: string;
  readonly dockCompareChoices: string;
  readonly dockActionCountSummary: (count: number) => string;
  readonly dockPrefillHint: string;
  readonly dockActionFixError: string;
  readonly dockActionFixErrorDetail: string;
  readonly dockActionFixErrorPrompt: string;
  readonly dockActionOpenPreview: (portSuffix: string) => string;
  readonly dockActionOpenTarget: (target: string) => string;
  readonly dockActionOpenPr: (prNumber: string) => string;
  readonly dockActionOpenRelease: string;
  readonly dockActionChooseToken: (token: string) => string;
  readonly dockActionChoosePrompt: (token: string) => string;
  readonly dockActionPackToken: (token: string) => string;
  readonly dockActionViewDiff: (count: number) => string;
  readonly dockActionCommit: string;
  readonly dockActionCommitDetail: string;
  readonly dockActionCommitPrompt: string;
}

const EN_MESSAGES: WeftMessages = {
  current: "Current",
  resetsIn: (duration) => `Resets in ${duration}`,
  remaining: "left",
  usedPercent: (percent) => `${percent}% used`,
  lastDay: "Today",
  last30Days: "30d Tokens",
  todayEst: "Today est.",
  resetCredits: "Resets",
  resetCreditsCount: (count) => `${count}`,
  tokenActivity: "Token activity",
  allDominant: "All",
  currentAgent: "Current",
  noActivity: "No activity",
  recentWeeks: (weeks) => `Last ${weeks}w`,
  dominantLabel: (provider) => `Top: ${provider}`,
  primaryDeviceBadge: "This Mac",
  otherDevicesHeading: "Other devices",
  deviceOnline: "Online",
  deviceOffline: "Offline",
  deviceConnecting: "Connecting",
  deviceOutdated: "Update needed",
  noProjectsOnDevice: "No active projects",
  sidebarSingleProjectsHeading: "Projects",
  sidebarAddProject: "Add project",
  sidebarNewChatOnDevice: (deviceLabel) => `New chat on ${deviceLabel}`,
  sidebarPinnedLabel: "Pinned",
  sidebarChatsLabel: "Quick Chats",
  sidebarSnoozedLabel: "Snoozed",
  sidebarSettledLabel: "Completed",
  doneTitle: "Completed",
  doneSearchPlaceholder: "Search title, project, or summary…",
  doneEmptyTitle: "No completed threads",
  doneEmptyDesc: "Threads you settle across any device will show up here for easy reference.",
  doneRestoreAction: "Move back",
  doneCount: (count) => `${count} completed`,
  doneLoadMore: (count) => `Show ${count} more`,
  doneLoadingMore: "Loading older threads…",
  doneLoadFailedRetry: "Could not load older threads. Retry",
  overviewBucketDone: "Completed",
  doneStageModeSummary: "Summary",
  doneGroupToday: "Today",
  doneGroupYesterday: "Yesterday",
  doneGroupThisWeek: "This week",
  doneGroupEarlier: "Earlier",
  doneSummaryTitle: "Session summary",
  doneSummaryLoading: "Summarizing this completed thread…",
  doneSummaryGenerate: "Generate summary",
  doneSummaryRefresh: "Regenerate",
  doneSummaryEmpty: "No conversation turns to summarize yet.",
  doneSummaryNoModelHint: "Summary model unavailable right now. Showing latest reply below.",
  doneOutputsTitle: "Outputs & references",
  doneInitialPromptLabel: "Started with",
  doneFinalReplyLabel: "Final conclusion",
  doneFollowUpPlaceholder: "Follow up to move back to In Progress…",
  doneKeyHint: "↑ ↓ Switch · C Full chat · U Move back",
  doneSettledNotice: (title) => `Moved "${title}" to Completed`,
  doneViewCompleted: "View Completed",
  doneUndoSettle: "Undo",
  overviewNavLabel: "In Progress",
  overviewTitle: "In Progress",
  overviewFilterActive: "Active",
  overviewFilterAttention: "Needs attention",
  overviewFilterAllProjects: "All projects",
  overviewAllDevices: "All devices",
  overviewNeedsAttention: "Needs your attention",
  overviewStatusApproval: "Pending approval",
  overviewStatusInput: "Awaiting input",
  overviewStatusRequest: "Guest request",
  overviewStatusFailed: "Failed",
  overviewStatusWorking: "Working",
  overviewStatusUnread: "Done",
  overviewStatusIdle: "Idle",
  overviewSummaryAttention: (count) => `${count} awaiting`,
  overviewSummaryWorking: (count) => `${count} working`,
  overviewSummaryUnread: (count) => `${count} done`,
  overviewSummaryOpen: (count) => `${count} open`,
  overviewSummaryQuiet: "All quiet",
  overviewAllQuietTitle: "Everything is quiet",
  overviewAllQuietDesc: "Nothing waiting on you or running across your devices right now.",
  overviewNoAttentionTitle: "Nothing waiting on you",
  overviewNoAttentionDesc: "No approvals, questions, or unread failures right now.",
  overviewViewAllProjects: "View all projects",
  overviewOpenTodos: "Open Todos",
  overviewNewThread: "New thread",
  overviewShowMore: (count) => `Show ${count} more`,
  overviewShowLess: "Show less",
  overviewNoActiveInProject: "No active threads",
  overviewScratchProject: "Quick Chats",
  overviewThreadCount: (count) => `${count} ${count === 1 ? "thread" : "threads"}`,
  overviewLayoutSplit: "Split Inbox",
  overviewLayoutStream: "Focused Stream",
  overviewLayoutProjects: "All Projects",
  overviewBucketAll: "All",
  overviewBucketNeedsYou: "Needs you",
  overviewBucketWorking: "In progress",
  overviewAllProjectsFilter: "All projects",
  overviewAllProvidersFilter: "All",
  overviewOtherProvider: "Other",
  overviewClearFilters: "Clear filter",
  overviewNeedsYouEmptyTitle: "Inbox zero",
  overviewNeedsYouEmptyDesc: "Nothing waiting on you right now across your devices.",
  overviewWorkingEmptyTitle: "No agents running",
  overviewWorkingEmptyDesc: "Threads actively running in the background will appear here.",
  overviewGoToNeedsYou: "View Needs you",
  overviewGoToWorking: (count) => `View ${count} running`,
  overviewGroupAttention: "Needs action",
  overviewGroupWorking: "In progress",
  overviewGroupDone: "Just finished",
  overviewGroupOpen: "Open",
  overviewActionStop: "Stop",
  overviewActionSettle: "Done",
  overviewActionOpenFull: "Full view",
  overviewActionOpenSplit: "Open in split",
  overviewActionSend: "Send",
  overviewSteerMode: "Steer",
  overviewQueueMode: "Queue",
  overviewQuickInputWorking: "Steer mid-turn…",
  overviewQuickInputQueue: "Queue next instruction…",
  overviewQuickInputIdle: "Follow up without leaving overview…",
  overviewSubagentCount: (count) => `${count} subagent${count === 1 ? "" : "s"}`,
  overviewKeyHint: "↑ ↓ switch · E done",
  overviewMultiQuestionInSplit: "Answer full prompt in split view",
  overviewActSubagentApproval: "Subagent awaiting approval",
  overviewActSubagentInput: "Subagent awaiting your reply",
  overviewActRateLimited: "Rate limited, waiting to resume",
  overviewActRunFailed: "Run interrupted with an error",
  overviewActAwaitingApproval: "Waiting for approval to continue",
  overviewActAwaitingInput: "Waiting for your decision",
  overviewActGuestRequest: "Guest message waiting for review",
  overviewActSubagentsWorking: (count) => `${count} subagent${count === 1 ? "" : "s"} working`,
  overviewActWaitingDelegated: "Waiting for delegated work",
  overviewActWorking: "Working on current turn",
  overviewActPlanReady: "Plan ready for review",
  overviewActFinishedTurn: "Finished latest turn",
  overviewActRunningCmd: (cmd) => `Running ${cmd}`,
  overviewActEditingFile: (name) => `Editing ${name}`,
  overviewActSearchingPattern: (pattern) => `Searching ${pattern}`,
  overviewActSearchingWorkspace: "Searching workspace",
  overviewActSearchingWebQuery: (query) => `Searching web: ${query}`,
  overviewActSearchingWeb: "Searching the web",
  overviewActSubagentProgress: (title) => `Subagent · ${title}`,
  overviewActRunningTool: (tool) => `Running ${tool}`,
  overviewActThinking: "Thinking…",
  overviewAgeNow: "now",
  overviewAgeMinutes: (count) => `${count}m`,
  overviewAgeHours: (count) => `${count}h`,
  overviewAgeDays: (count) => `${count}d`,
  overviewPriorityLabel: "Priority",
  overviewPriorityUrgent: "Urgent",
  overviewPriorityHigh: "High",
  overviewPriorityMedium: "Medium",
  overviewPriorityLow: "Low",
  overviewPriorityUrgentHint: "Manual only",
  overviewPriorityResetAuto: "Reset to auto",
  overviewPrioritySourceUser: "Set manually",
  overviewPrioritySourceAi: "AI triage",
  overviewPrioritySourceRule: "Matched rule",
  overviewPrioritySourceDefault: "Default by status",
  overviewPriorityRememberProjectHigh: (project) => `Always prioritize ${project} high`,
  overviewPriorityRememberProjectLow: (project) => `Always prioritize ${project} low`,
  overviewStageModeCard: "Decision card",
  overviewStageModeChat: "Full chat",
  overviewCardEarlierMessages: (count) => `${count} earlier message${count === 1 ? "" : "s"}`,
  overviewCardExpandFullChat: "Expand full chat",
  overviewCardBackToCard: "Back to card",
  overviewCardLatestPromptLabel: "Your last ask",
  overviewCardFilesChanged: (count) => `${count} file${count === 1 ? "" : "s"} changed`,
  overviewCardNoOutputYet: "Waiting for the agent's latest update…",
  overviewCardWorkingHeadline: "Working on your latest request",
  overviewCardWorkingPendingHint:
    "Still running this turn. No new result yet; it will return to Needs you when finished.",
  overviewCardWorkingStepsLabel: "Current turn steps",
  overviewCardWorkingStreamLabel: "Live output (this turn)",
  overviewCardApprovePrimary: "Approve",
  overviewCardDonePrimary: "Mark done",
  overviewCardSnoozeAction: "Snooze 1h",
  overviewCardReplyAction: "Reply",
  overviewCardReplyPlaceholder: "Reply or paste a screenshot…",
  overviewCardReplyAddImage: "Attach image",
  overviewCardReplyRemoveImage: "Remove image",
  overviewCardReplyPasteHint: "Paste screenshot or attach image",
  overviewCardDecisionPromptBadge: "Waiting for your choice",
  overviewCardDecisionRecommended: "Recommended",
  overviewCardDecisionCustomReply: "Or reply with details / screenshot…",
  overviewCardDecisionChoosePrefix: (label) => `Go with: ${label}`,
  overviewCardDecisionYesAction: (action) => `Yes, ${action}`,
  overviewCardDecisionYesDefault: "Yes, go ahead",
  overviewCardDecisionClarify: "Wait, let me clarify",
  overviewCardImageTooLarge: "Image is too large to attach.",
  overviewCardPlanBadge: "Proposed plan",
  overviewCardErrorBadge: "Error",
  overviewCardInsightPrefix: "Triage",
  overviewCardOpenDiff: "Inspect in full view",
  overviewTriageMemoryButton: "Triage",
  overviewTriageMemoryTitle: "Triage & learning",
  overviewTriageAiToggleLabel: "Auto-score with fast model",
  overviewTriageAiReadyDesc:
    "Scores High, Medium, or Low with a one-line decision summary. Urgent is always manual only.",
  overviewTriageAiPinnedDesc: (model) =>
    `Using ${model} for priority scoring and one-line summaries. Urgent stays manual only.`,
  overviewTriageAiOfflineDesc:
    "No direct fast text model configured yet. Pick a model below or add one in Settings.",
  overviewTriageModelLabel: "Triage model",
  overviewTriageModelAuto: "Auto (fast model)",
  overviewTriageModelAutoWithProvider: (provider) => `Auto · ${provider}`,
  overviewTriageModelResetAuto: "Auto",
  overviewTriageModelSettingsLink: "Configure fast text models",
  overviewTriageModelNoProviders: "No model providers connected",
  overviewTriageRescoreAction: "Re-score",
  overviewTriageScoringBadge: "Scoring…",
  overviewTriageRulesHeading: "Preference rules",
  overviewTriageRuleKindCustom: "Preference",
  overviewTriageRuleKindKeyword: "Keywords",
  overviewTriageRulePlaceholderCustom: "e.g. Prioritize deploy, release, or prod bug fixes high",
  overviewTriageRulePlaceholderKeyword: "e.g. deploy, release, hotfix",
  overviewTriageRuleAddAction: "Add",
  overviewTriageRuleLearnedTag: "Learned",
  overviewTriageRuleEmpty:
    "Adjust any thread's priority or add a rule here so triage adapts to your workflow.",
  overviewTriageFeedbackHeading: "Recent adjustments",
  overviewTriageFeedbackClear: "Reset learned",
  overviewTriageFeedbackEmpty: "No manual priority adjustments recorded yet.",
  overviewTriageProjectRuleLabel: (project, level) => `${project} -> ${level}`,
  overviewStreamColAgent: "Agent",
  overviewStreamColTask: "Task",
  overviewStreamColPriority: "Priority",
  overviewStreamColTime: "Time",
  overviewKeyHintEnhanced: "↑ ↓ switch · E done · R reply · C chat",
  todosNavLabel: "Todos",
  todosTitle: "Todos",
  todosPlaceholder: "Add a todo… press Enter to save",
  todosNotePlaceholder: "Optional context or prompt details…",
  todosAddButton: "Add",
  todosAddNoteToggle: "Add note",
  todosHideNoteToggle: "Hide note",
  todosNoProject: "No project",
  todosFilterOpen: (count) => (count > 0 ? `Open (${count})` : "Open"),
  todosFilterCompleted: (count) => (count > 0 ? `Completed (${count})` : "Completed"),
  todosGroupByTime: "Recent",
  todosGroupByProject: "By project",
  todosClearCompleted: "Clear completed",
  todosStartThread: "Start thread",
  todosOpenThread: "Open thread",
  todosDelete: "Delete todo",
  todosEmptyTitle: "Your queue is clear",
  todosEmptyDesc:
    "Jot down ideas or next steps for any project, then launch a thread whenever you're ready.",
  todosCompletedEmpty: "No completed todos yet.",
  todosUnassignedGroup: "General",
  todosLinkedBadge: "Thread",
  vaToggleLabel: "Annotate",
  vaToggleActiveLabel: "Annotating",
  vaToolSelect: "Select / Move (V)",
  vaToolArrow: "Arrow + Note (A)",
  vaToolRect: "Box + Note (R)",
  vaToolBrush: "Brush highlight (B)",
  vaUndo: "Undo",
  vaRedo: "Redo",
  vaClearAll: "Clear all",
  vaClearPage: "Clear page",
  vaSendToModel: "Send to model",
  vaSending: "Sending…",
  vaAttachToInput: "Attach to composer instead",
  vaCountSummary: (count, pages) => `${count} marked · ${pages} pages`,
  vaCountSinglePage: (count) => `${count} marked`,
  vaEmptyHint: "Draw an arrow, box, or brush stroke directly on the page to annotate",
  vaNotePlaceholder: "Describe what to change here…",
  vaNoteHint: "Enter to place · Esc shape only",
  vaNoteConfirm: "Done",
  vaDeleteAnnotation: "Delete annotation",
  vaLastRoundToggle: (count) => `Compare last round (${count})`,
  vaLastRoundHide: "Hide last round",
  vaPageBadge: (kind, page) =>
    kind === "slide" ? `Slide ${page}` : kind === "page" ? `Page ${page}` : "Image",
  vaExportFailedTitle: "Could not export visual annotations",
  vaAttachmentCapWarning: (max, total) =>
    `Annotated ${total} pages, but a single turn supports up to ${max} images. Only the first ${max} pages will be sent.`,
  vaAttachedToast: (count) =>
    `Added ${count} visual annotation${count === 1 ? "" : "s"} to composer`,
  vaSentToast: (count, pages) =>
    pages > 1
      ? `Sent ${count} annotations across ${pages} pages to model`
      : `Sent ${count} visual annotation${count === 1 ? "" : "s"} to model`,
  vaReadOnlySendHint: "This session cannot send messages right now.",
  snapShotsTipBody: "Enable SnapShots to capture screen areas or windows right into your prompt.",
  snapShotsTipAction: "Open SnapShots",
  snapShotsTipDismiss: "Dismiss SnapShots tip",
  overviewAwaySummary: (minutes, attention, done, working) =>
    `Away ${minutes}m: ${attention} waiting for you · ${done} completed · ${working} running`,
  overviewAwayDismiss: "Dismiss away summary",
  resourcesPanelTitle: "Outputs & Sources",
  resourcesRefresh: "Refresh",
  resourcesLoading: "Scanning thread outputs…",
  resourcesEmpty: "No modified files, local URLs, web sources, or attachments recorded yet.",
  resourcesModifiedFiles: "Modified files",
  resourcesLocalUrls: "Local URLs",
  resourcesWebSources: "Web sources",
  resourcesAttachments: "Attachments",
  resourcesOpenDiff: "Open Diff",
  resourcesCopyPath: "Copy path",
  resourcesCopied: "Copied",
  resourcesOpenUrl: "Open",
  todosExtractButton: "Extract from chat",
  todosExtractTitle: "Extract quote-verified todos",
  todosExtractPickThread: "Select a recent thread",
  todosExtractRun: "Extract",
  todosExtractRunning: "Extracting…",
  todosExtractEmpty: "No explicit user follow-ups found with verbatim quote support.",
  todosExtractRejected: (count) =>
    `${count} unverified candidate${count === 1 ? "" : "s"} skipped (no verbatim quote).`,
  todosExtractAdd: "Add to Todos",
  todosSourceQuote: "Verified quote",
  todosOpenKanban: "Kanban Board",
  recapButton: "Recap",
  recapLoading: "Summarizing…",
  recapTitle: "Thread recap",
  recapNextAction: "Next:",
  recapDismiss: "Dismiss recap",
  dockApproval: "Waiting for approval",
  dockApprovalCount: (count) => `${count} approvals waiting`,
  dockInput: "Waiting for your answer",
  dockBlocked: "Run interrupted or failed",
  dockPreparing: "Preparing workspace…",
  dockThinking: "Thinking",
  dockWorking: "Working",
  dockWriting: "Writing reply",
  dockSubagents: (count) => (count === 1 ? "1 subagent" : `${count} subagents`),
  dockDone: "Done",
  dockWorkedFor: (duration) => `in ${duration}`,
  dockExpand: "Show active details",
  dockCollapse: "Hide active details",
  dockStop: "Stop",
  dockTaskProgress: "Task progress",
  dockSubagentsSection: "Subagents",
  dockInputPrevious: "Previous",
  dockInputNext: "Next",
  dockInputSubmit: "Submit",
  dockInputSubmitting: "Submitting…",
  dockCustomAnswerPlaceholder: "Other answer (optional)…",
  dockTypeAnswerPlaceholder: "Type your answer…",
  dockSelectedCount: (count) => `${count} selected`,
  dockDismiss: "Dismiss suggestions",
  dockKeyTakeaway: "Key takeaway",
  dockSmartRefined: "Smart brief",
  dockQuickOpen: "Quick open",
  dockSuggestedReplies: "Suggested replies",
  dockRecommended: "Recommended",
  dockDeepAnalyze: "AI refine",
  dockAnalyzing: "Refining…",
  dockMoreActions: "More actions",
  dockCompareChoices: "Compare",
  dockActionCountSummary: (count) => `${count} actions`,
  dockPrefillHint: "Click to send",
  dockActionFixError: "Diagnose & fix error",
  dockActionFixErrorDetail: "Ask Evie to diagnose and resolve the failure",
  dockActionFixErrorPrompt: "Please diagnose why the last run failed and fix it.",
  dockActionOpenPreview: (portSuffix) => `Open preview${portSuffix}`,
  dockActionOpenTarget: (target) => `Open ${target}`,
  dockActionOpenPr: (prNumber) => `Open PR #${prNumber}`,
  dockActionOpenRelease: "Open Release",
  dockActionChooseToken: (token) => `Choose ${token}`,
  dockActionChoosePrompt: (token) => `Go with ${token}`,
  dockActionPackToken: (token) => `Start ${token}`,
  dockActionViewDiff: (count) => `View diff (${count})`,
  dockActionCommit: "Looks good, commit",
  dockActionCommitDetail: "Prefills the composer for confirmation",
  dockActionCommitPrompt: "Looks good, please commit these changes.",
};

const CATALOG: Readonly<Record<string, WeftMessages>> = {
  en: EN_MESSAGES,
  zh: {
    current: "当前",
    resetsIn: (duration) => `${duration}后重置`,
    remaining: "剩余",
    usedPercent: (percent) => `已用 ${percent}%`,
    lastDay: "今日 Tokens",
    last30Days: "30 天 Tokens",
    todayEst: "今日估算",
    resetCredits: "额度重置",
    resetCreditsCount: (count) => `${count} 次`,
    tokenActivity: "Token 活动",
    allDominant: "全部主力",
    currentAgent: "当前",
    noActivity: "无记录",
    recentWeeks: (weeks) => `近 ${weeks} 周`,
    dominantLabel: (provider) => `主力 ${provider}`,
    primaryDeviceBadge: "本机",
    otherDevicesHeading: "其他设备",
    deviceOnline: "在线",
    deviceOffline: "离线",
    deviceConnecting: "连接中",
    deviceOutdated: "需更新",
    noProjectsOnDevice: "暂无项目",
    sidebarSingleProjectsHeading: "Projects",
    sidebarAddProject: "添加项目",
    sidebarNewChatOnDevice: (deviceLabel) => `在 ${deviceLabel} 上新建对话`,
    sidebarPinnedLabel: "Pinned",
    sidebarChatsLabel: "临时对话",
    sidebarSnoozedLabel: "已延后",
    sidebarSettledLabel: "已完成",
    doneTitle: "已完成",
    doneSearchPlaceholder: "搜索标题、项目或总结…",
    doneEmptyTitle: "暂无已完成对话",
    doneEmptyDesc: "你在各台设备上标记完成的对话会归档到这里，点击即可在右侧查看总结与产出。",
    doneRestoreAction: "移回进行中",
    doneCount: (count) => `${count} 条已完成`,
    doneLoadMore: (count) => `加载更多（还有 ${count} 条）`,
    doneLoadingMore: "正在加载更早记录…",
    doneLoadFailedRetry: "加载更早记录失败，点击重试",
    overviewBucketDone: "已完成",
    doneStageModeSummary: "总结卡片",
    doneGroupToday: "今天",
    doneGroupYesterday: "昨天",
    doneGroupThisWeek: "本周",
    doneGroupEarlier: "更早",
    doneSummaryTitle: "会话总结",
    doneSummaryLoading: "正在提炼本次对话总结…",
    doneSummaryGenerate: "生成总结",
    doneSummaryRefresh: "重新总结",
    doneSummaryEmpty: "这条对话暂无可总结的正文记录。",
    doneSummaryNoModelHint: "当前暂未检测到可用的总结模型，以下展示本对话最终回复。",
    doneOutputsTitle: "本对话产出",
    doneInitialPromptLabel: "初始需求",
    doneFinalReplyLabel: "最终回复",
    doneFollowUpPlaceholder: "继续追问（将自动移回进行中）…",
    doneKeyHint: "↑ ↓ 切换 · C 完整对话 · U 移回进行中",
    doneSettledNotice: (title) => `已将「${title}」移入已完成`,
    doneViewCompleted: "查看已完成",
    doneUndoSettle: "撤销",
    overviewNavLabel: "进行中",
    overviewTitle: "进行中",
    overviewFilterActive: "进行中",
    overviewFilterAttention: "待我处理",
    overviewFilterAllProjects: "全部项目",
    overviewAllDevices: "全部设备",
    overviewNeedsAttention: "待你处理",
    overviewStatusApproval: "待审批",
    overviewStatusInput: "等待输入",
    overviewStatusRequest: "访客请求",
    overviewStatusFailed: "执行失败",
    overviewStatusWorking: "运行中",
    overviewStatusUnread: "新完成",
    overviewStatusIdle: "空闲",
    overviewSummaryAttention: (count) => `${count} 待处理`,
    overviewSummaryWorking: (count) => `${count} 运行中`,
    overviewSummaryUnread: (count) => `${count} 新完成`,
    overviewSummaryOpen: (count) => `${count} 待收尾`,
    overviewSummaryQuiet: "全部空闲",
    overviewAllQuietTitle: "所有项目当前都很安静",
    overviewAllQuietDesc: "目前各台设备上没有待处理或运行中的任务。",
    overviewNoAttentionTitle: "暂无待你处理的事项",
    overviewNoAttentionDesc: "当前没有待审批、待回复或未读失败的会话。",
    overviewViewAllProjects: "查看全部项目",
    overviewOpenTodos: "打开待办",
    overviewNewThread: "新建会话",
    overviewShowMore: (count) => `展开其余 ${count} 条`,
    overviewShowLess: "收起",
    overviewNoActiveInProject: "当前无进行中会话",
    overviewScratchProject: "临时对话",
    overviewThreadCount: (count) => `${count} 条会话`,
    overviewLayoutSplit: "焦点分屏",
    overviewLayoutStream: "单栏专注流",
    overviewLayoutProjects: "全部项目",
    overviewBucketAll: "全部",
    overviewBucketNeedsYou: "待我处理",
    overviewBucketWorking: "运行中",
    overviewAllProjectsFilter: "全部项目",
    overviewAllProvidersFilter: "全部",
    overviewOtherProvider: "其他",
    overviewClearFilters: "清除筛选",
    overviewNeedsYouEmptyTitle: "待处理已清空",
    overviewNeedsYouEmptyDesc: "各台设备上目前没有等你审批、回复或验收的对话。",
    overviewWorkingEmptyTitle: "当前没有运行中的任务",
    overviewWorkingEmptyDesc: "后台正在并行执行的会话会安静列在这里，跑完后自动回到待我处理。",
    overviewGoToNeedsYou: "查看待我处理",
    overviewGoToWorking: (count) => `查看 ${count} 个运行中`,
    overviewGroupAttention: "等待处理",
    overviewGroupWorking: "正在进行",
    overviewGroupDone: "刚刚完成",
    overviewGroupOpen: "待收尾",
    overviewActionStop: "停止",
    overviewActionSettle: "完成",
    overviewActionOpenFull: "全屏",
    overviewActionOpenSplit: "分屏查看",
    overviewActionSend: "发送",
    overviewSteerMode: "插话",
    overviewQueueMode: "排队",
    overviewQuickInputWorking: "中途插话，实时纠偏当前执行…",
    overviewQuickInputQueue: "加入排队，本轮结束后自动执行…",
    overviewQuickInputIdle: "直接追问，无需离开总览…",
    overviewSubagentCount: (count) => `${count} 子智能体`,
    overviewKeyHint: "↑ ↓ 切换 · E 完成",
    overviewMultiQuestionInSplit: "在分屏中完成多题回复",
    overviewActSubagentApproval: "子智能体等待审批放行",
    overviewActSubagentInput: "子智能体等待你的回复",
    overviewActRateLimited: "触发速率限制，等待恢复",
    overviewActRunFailed: "本轮执行受阻",
    overviewActAwaitingApproval: "等待批准继续执行",
    overviewActAwaitingInput: "等待你选择或补充说明",
    overviewActGuestRequest: "收到待确认的访客消息",
    overviewActSubagentsWorking: (count) => `${count} 个子智能体并行协作中`,
    overviewActWaitingDelegated: "等待子任务结果返回",
    overviewActWorking: "正在执行当前任务",
    overviewActPlanReady: "已生成执行计划，待确认",
    overviewActFinishedTurn: "已完成本轮输出",
    overviewActRunningCmd: (cmd) => `运行 ${cmd}`,
    overviewActEditingFile: (name) => `编辑 ${name}`,
    overviewActSearchingPattern: (pattern) => `搜索 ${pattern}`,
    overviewActSearchingWorkspace: "检索工作区文件",
    overviewActSearchingWebQuery: (query) => `联网检索 ${query}`,
    overviewActSearchingWeb: "联网检索资料",
    overviewActSubagentProgress: (title) => `子智能体 · ${title}`,
    overviewActRunningTool: (tool) => `调用 ${tool}`,
    overviewActThinking: "正在思考规划…",
    overviewAgeNow: "刚刚",
    overviewAgeMinutes: (count) => `${count}分`,
    overviewAgeHours: (count) => `${count}时`,
    overviewAgeDays: (count) => `${count}天`,
    overviewPriorityLabel: "优先级",
    overviewPriorityUrgent: "紧急",
    overviewPriorityHigh: "高",
    overviewPriorityMedium: "中",
    overviewPriorityLow: "低",
    overviewPriorityUrgentHint: "仅手动",
    overviewPriorityResetAuto: "恢复自动判断",
    overviewPrioritySourceUser: "你手动调整",
    overviewPrioritySourceAi: "AI 自动评估",
    overviewPrioritySourceRule: "命中偏好规则",
    overviewPrioritySourceDefault: "按状态默认",
    overviewPriorityRememberProjectHigh: (project) => `记住「${project}」默认高优先`,
    overviewPriorityRememberProjectLow: (project) => `记住「${project}」默认低优先`,
    overviewStageModeCard: "决策卡片",
    overviewStageModeChat: "完整对话",
    overviewCardEarlierMessages: (count) => `${count} 条历史消息`,
    overviewCardExpandFullChat: "展开完整对话",
    overviewCardBackToCard: "返回决策卡片",
    overviewCardLatestPromptLabel: "你刚才的要求",
    overviewCardFilesChanged: (count) => `改动 ${count} 个文件`,
    overviewCardNoOutputYet: "正在等待智能体返回本轮最新结果…",
    overviewCardWorkingHeadline: "正在执行你的最新要求",
    overviewCardWorkingPendingHint: "本轮仍在运行，尚未输出新结论；完成后会自动回到「待我处理」。",
    overviewCardWorkingStepsLabel: "本轮执行轨迹",
    overviewCardWorkingStreamLabel: "本轮实时输出",
    overviewCardApprovePrimary: "批准并继续",
    overviewCardDonePrimary: "标记完成",
    overviewCardSnoozeAction: "1小时后再看",
    overviewCardReplyAction: "回复",
    overviewCardReplyPlaceholder: "直接回复或粘贴截图…",
    overviewCardReplyAddImage: "添加图片",
    overviewCardReplyRemoveImage: "移除图片",
    overviewCardReplyPasteHint: "支持粘贴截图或选图",
    overviewCardDecisionPromptBadge: "待你决策",
    overviewCardDecisionRecommended: "推荐",
    overviewCardDecisionCustomReply: "或补充说明 / 贴图回复…",
    overviewCardDecisionChoosePrefix: (label) => `选这个：${label}`,
    overviewCardDecisionYesAction: (action) => `是的，${action}`,
    overviewCardDecisionYesDefault: "是的，直接继续",
    overviewCardDecisionClarify: "先等等，我补充说明",
    overviewCardImageTooLarge: "图片体积超出上限，请压缩后再发送。",
    overviewCardPlanBadge: "执行计划",
    overviewCardErrorBadge: "异常信息",
    overviewCardInsightPrefix: "分拣依据",
    overviewCardOpenDiff: "打开完整视图查看改动",
    overviewTriageMemoryButton: "分拣记忆",
    overviewTriageMemoryTitle: "智能分拣与偏好记忆",
    overviewTriageAiToggleLabel: "快速模型自动分拣",
    overviewTriageAiReadyDesc:
      "后台自动评定高/中/低优先级并提炼一句话决策摘要，绝不自动标为「紧急」。",
    overviewTriageAiPinnedDesc: (model) =>
      `已指定使用 ${model} 自动评定高/中/低优先级并生成一句话摘要，绝不自动标为「紧急」。`,
    overviewTriageAiOfflineDesc: "暂未配置直连快速文本模型，可在下方直接指定模型，或前往设置添加。",
    overviewTriageModelLabel: "分拣模型",
    overviewTriageModelAuto: "自动（优先快速模型）",
    overviewTriageModelAutoWithProvider: (provider) => `自动 · ${provider}`,
    overviewTriageModelResetAuto: "恢复自动",
    overviewTriageModelSettingsLink: "去设置添加直连快速模型",
    overviewTriageModelNoProviders: "当前未检测到可用模型",
    overviewTriageRescoreAction: "重新评估",
    overviewTriageScoringBadge: "评估中…",
    overviewTriageRulesHeading: "你的分拣规则",
    overviewTriageRuleKindCustom: "自然语言偏好",
    overviewTriageRuleKindKeyword: "关键词命中",
    overviewTriageRulePlaceholderCustom: "例如：涉及发布、打包报错、审批的优先看",
    overviewTriageRulePlaceholderKeyword: "例如：发布, 打包, 线上, 报错",
    overviewTriageRuleAddAction: "添加",
    overviewTriageRuleLearnedTag: "已自动学到",
    overviewTriageRuleEmpty: "手动调整几次优先级或直接写一条规则，排序就会越用越贴合你。",
    overviewTriageFeedbackHeading: "最近手动纠偏",
    overviewTriageFeedbackClear: "重置学习记录",
    overviewTriageFeedbackEmpty: "暂无手动调优记录，在列表中点击四格信号图标即可调级并教会它。",
    overviewTriageProjectRuleLabel: (project, level) => `项目「${project}」倾向${level}优先`,
    overviewStreamColAgent: "智能体 / 项目",
    overviewStreamColTask: "任务与最新进展",
    overviewStreamColPriority: "优先级",
    overviewStreamColTime: "时间",
    overviewKeyHintEnhanced: "↑ ↓ 切换 · E 完成 · R 回复 · C 完整对话",
    todosNavLabel: "待办",
    todosTitle: "待办",
    todosPlaceholder: "记下一条待办，回车直接保存…",
    todosNotePlaceholder: "补充说明或预设提示词（可选）…",
    todosAddButton: "添加",
    todosAddNoteToggle: "加备注",
    todosHideNoteToggle: "收起备注",
    todosNoProject: "不绑定项目",
    todosFilterOpen: (count) => (count > 0 ? `待完成 (${count})` : "待完成"),
    todosFilterCompleted: (count) => (count > 0 ? `已完成 (${count})` : "已完成"),
    todosGroupByTime: "按时间",
    todosGroupByProject: "按项目",
    todosClearCompleted: "清空已完成",
    todosStartThread: "开对话",
    todosOpenThread: "看对话",
    todosDelete: "删除待办",
    todosEmptyTitle: "待办清单已清空",
    todosEmptyDesc: "随手记下各项目接下来要做的事，需要时一键在对应设备和项目里发起对话。",
    todosCompletedEmpty: "还没有已完成的待办。",
    todosUnassignedGroup: "未归类",
    todosLinkedBadge: "已开对话",
    vaToggleLabel: "标注",
    vaToggleActiveLabel: "标注中",
    vaToolSelect: "选择 / 移动 (V)",
    vaToolArrow: "箭头 + 批注 (A)",
    vaToolRect: "框选 + 批注 (R)",
    vaToolBrush: "画笔涂鸦 (B)",
    vaUndo: "撤销",
    vaRedo: "重做",
    vaClearAll: "清空全部",
    vaClearPage: "清空本页",
    vaSendToModel: "发给模型修改",
    vaSending: "发送中…",
    vaAttachToInput: "改为附到输入框",
    vaCountSummary: (count, pages) => `已标 ${count} 处 · ${pages} 页`,
    vaCountSinglePage: (count) => `已标 ${count} 处`,
    vaEmptyHint: "直接在画面上画箭头、框选或涂鸦，松手即可输入修改意见",
    vaNotePlaceholder: "输入这里的修改意见…",
    vaNoteHint: "Enter 确认 · Esc 留图形",
    vaNoteConfirm: "确认",
    vaDeleteAnnotation: "删除标注",
    vaLastRoundToggle: (count) => `对比上轮标注 (${count})`,
    vaLastRoundHide: "隐藏上轮对比",
    vaPageBadge: (kind, page) =>
      kind === "slide" ? `第 ${page} 页` : kind === "page" ? `第 ${page} 页` : "图片",
    vaExportFailedTitle: "导出视觉标注失败",
    vaAttachmentCapWarning: (max, total) =>
      `当前标注了 ${total} 页，单次发送最多携带 ${max} 张图，本次将发送前 ${max} 页。`,
    vaAttachedToast: (count) => `已附加 ${count} 页视觉标注到输入框`,
    vaSentToast: (count, pages) =>
      pages > 1 ? `已将 ${pages} 页共 ${count} 处标注发给模型` : `已将 ${count} 处视觉标注发给模型`,
    vaReadOnlySendHint: "当前会话暂不可发送消息。",
    snapShotsTipBody:
      "开启 SnapShots 后，可随时截取屏幕区域或窗口直接附到输入框（已签名应用权限跨版本保持）。",
    snapShotsTipAction: "去开启 SnapShots",
    snapShotsTipDismiss: "关闭 SnapShots 提示",
    overviewAwaySummary: (minutes, attention, done, working) =>
      `你离开 ${minutes} 分钟：${attention} 个等你决定 · ${done} 个已完成 · ${working} 个运行中`,
    overviewAwayDismiss: "收起离开摘要",
    resourcesPanelTitle: "产出与来源",
    resourcesRefresh: "刷新",
    resourcesLoading: "正在汇总本对话产出…",
    resourcesEmpty: "本对话暂未产生修改文件、本地服务链接、网页来源或附件。",
    resourcesModifiedFiles: "已修改文件",
    resourcesLocalUrls: "本地运行地址",
    resourcesWebSources: "参考网页来源",
    resourcesAttachments: "对话附件",
    resourcesOpenDiff: "看 Diff",
    resourcesCopyPath: "复制路径",
    resourcesCopied: "已复制",
    resourcesOpenUrl: "打开",
    todosExtractButton: "从对话提取待办",
    todosExtractTitle: "从对话提取带原话校验的待办",
    todosExtractPickThread: "选择一条最近对话",
    todosExtractRun: "开始提取",
    todosExtractRunning: "提取中…",
    todosExtractEmpty: "未在这条对话中发现带原文依据的用户待办。",
    todosExtractRejected: (count) => `已自动过滤 ${count} 条无原文依据的候选待办。`,
    todosExtractAdd: "加入待办",
    todosSourceQuote: "原文校验",
    todosOpenKanban: "任务看板",
    recapButton: "快速回顾",
    recapLoading: "总结中…",
    recapTitle: "对话回看摘要",
    recapNextAction: "下一步：",
    recapDismiss: "收起摘要",
    dockApproval: "等待审批",
    dockApprovalCount: (count) => `${count} 项待审批`,
    dockInput: "等待你的回答",
    dockBlocked: "运行遇到问题",
    dockPreparing: "正在准备工作区…",
    dockThinking: "思考中",
    dockWorking: "正在处理",
    dockWriting: "正在撰写回复",
    dockSubagents: (count) => `${count} 个子代理`,
    dockDone: "已完成",
    dockWorkedFor: (duration) => `用时 ${duration}`,
    dockExpand: "展开运行详情",
    dockCollapse: "收起运行详情",
    dockStop: "停止",
    dockTaskProgress: "任务进度",
    dockSubagentsSection: "子代理",
    dockInputPrevious: "上一步",
    dockInputNext: "下一步",
    dockInputSubmit: "提交",
    dockInputSubmitting: "提交中…",
    dockCustomAnswerPlaceholder: "补充其他回答（可选）…",
    dockTypeAnswerPlaceholder: "输入你的回答…",
    dockSelectedCount: (count) => `已选 ${count} 项`,
    dockDismiss: "收起建议",
    dockKeyTakeaway: "本轮重点",
    dockSmartRefined: "智能提炼",
    dockQuickOpen: "快速打开",
    dockSuggestedReplies: "快捷回复",
    dockRecommended: "推荐",
    dockDeepAnalyze: "AI 深度提炼",
    dockAnalyzing: "提炼中…",
    dockMoreActions: "更多重点与操作",
    dockCompareChoices: "对比",
    dockActionCountSummary: (count) => `共 ${count} 项操作`,
    dockPrefillHint: "点击发送",
    dockActionFixError: "排查并修复报错",
    dockActionFixErrorDetail: "让 Evie 根据上轮失败信息继续修复",
    dockActionFixErrorPrompt: "请帮我分析上一轮失败原因并直接修复。",
    dockActionOpenPreview: (portSuffix) => `打开预览${portSuffix}`,
    dockActionOpenTarget: (target) => `打开 ${target}`,
    dockActionOpenPr: (prNumber) => `查看 PR #${prNumber}`,
    dockActionOpenRelease: "查看 Release",
    dockActionChooseToken: (token) => `选${token}`,
    dockActionChoosePrompt: (token) => `选${token}`,
    dockActionPackToken: (token) => `先做${token}`,
    dockActionViewDiff: (count) => `查看改动 (${count})`,
    dockActionCommit: "验收通过，提交代码",
    dockActionCommitDetail: "填入输入框待确认发送",
    dockActionCommitPrompt: "验收没问题，帮我提交这些改动。",
  },
  de: {
    ...EN_MESSAGES,
    current: "Aktuell",
    resetsIn: (duration) => `Wird in ${duration} zurückgesetzt`,
  },
  es: {
    ...EN_MESSAGES,
    current: "Actual",
    resetsIn: (duration) => `Se restablece en ${duration}`,
  },
  fr: {
    ...EN_MESSAGES,
    current: "Actuel",
    resetsIn: (duration) => `Réinitialisation dans ${duration}`,
  },
  ja: {
    ...EN_MESSAGES,
    current: "現在",
    resetsIn: (duration) => `${duration}後にリセット`,
  },
  ko: {
    ...EN_MESSAGES,
    current: "현재",
    resetsIn: (duration) => `${duration} 후 재설정`,
  },
  "pt-BR": {
    ...EN_MESSAGES,
    current: "Atual",
    resetsIn: (duration) => `Redefine em ${duration}`,
  },
  ru: {
    ...EN_MESSAGES,
    current: "Текущий",
    resetsIn: (duration) => `Сброс через ${duration}`,
  },
  sv: {
    ...EN_MESSAGES,
    current: "Aktuell",
    resetsIn: (duration) => `Återställs om ${duration}`,
  },
};

export function resolveWeftMessages(locale: string): WeftMessages {
  const exact = CATALOG[locale];
  if (exact) return exact;
  const base = locale.split("-")[0];
  if (base) {
    const match = CATALOG[base];
    if (match) return match;
  }
  return CATALOG.en!;
}

export function useWeftMessages(): WeftMessages {
  const locale = useLocale();
  return resolveWeftMessages(locale);
}
