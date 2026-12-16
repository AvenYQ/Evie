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
  doneSearchPlaceholder: "Filter completed threads…",
  doneEmptyTitle: "No completed threads",
  doneEmptyDesc: "Threads you settle across any device will show up here for easy reference.",
  doneRestoreAction: "Move back",
  doneCount: (count) => `${count} completed`,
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
  overviewSummaryQuiet: "All quiet",
  overviewAllQuietTitle: "Everything is quiet",
  overviewAllQuietDesc: "No threads are currently running or waiting for you across your devices.",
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
    sidebarSingleProjectsHeading: "项目",
    sidebarAddProject: "添加项目",
    sidebarNewChatOnDevice: (deviceLabel) => `在 ${deviceLabel} 上新建对话`,
    sidebarPinnedLabel: "置顶",
    sidebarChatsLabel: "临时对话",
    sidebarSnoozedLabel: "已延后",
    sidebarSettledLabel: "已完成",
    doneTitle: "已完成",
    doneSearchPlaceholder: "筛选已完成对话…",
    doneEmptyTitle: "暂无已完成对话",
    doneEmptyDesc: "你在各台设备上标记完成的对话会归档到这里，不占用侧边栏空间。",
    doneRestoreAction: "移回进行中",
    doneCount: (count) => `${count} 条已完成`,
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
    overviewSummaryQuiet: "全部空闲",
    overviewAllQuietTitle: "所有项目当前都很安静",
    overviewAllQuietDesc: "目前各台设备上没有正在运行或等待你确认的会话。",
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

function resolveWeftMessages(locale: string): WeftMessages {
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
