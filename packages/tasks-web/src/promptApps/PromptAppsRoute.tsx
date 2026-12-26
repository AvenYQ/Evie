import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  TrimmedNonEmptyString,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts/baseSchemas";
import type {
  PromptApp,
  PromptAppField,
  PromptAppRunMode,
  PromptAppScope,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  PlayIcon,
  PlusIcon,
  SaveIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { SidebarInset } from "../../../../apps/web/src/components/ui/sidebar.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { WorkspacePageHeader } from "../../../../apps/web/src/components/WorkspacePageHeader.tsx";
import { isElectron } from "../../../../apps/web/src/env.ts";
import { useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { useHandleNewThread } from "../../../../apps/web/src/hooks/useHandleNewThread.ts";
import type { SidebarComputer } from "../../../../apps/web/src/sidebarComputers/useSidebarComputers.ts";
import { useProjects } from "../../../../apps/web/src/state/entities.ts";
import {
  ComputerSwitcherPill,
  useActiveFeatureEnvironment,
} from "../bots/ActiveComputerSwitcher.tsx";
import { useBots } from "../bots/botData.tsx";
import { useIsZhLocale, zhEn } from "../evieLocale.ts";
import { eviePromptAppsRpc } from "../rpc/evieTasksRpc.ts";

interface EditableField extends PromptAppField {
  readonly rowKey: string;
  readonly optionsText: string;
}

let fieldRowSeq = 0;
function nextFieldRowKey(): string {
  fieldRowSeq += 1;
  return `field-${fieldRowSeq}`;
}

function toEditableField(field: PromptAppField): EditableField {
  return {
    ...field,
    rowKey: nextFieldRowKey(),
    optionsText: (field.options ?? []).join(", "),
  };
}

function emptyField(): EditableField {
  return toEditableField({
    name: "topic",
    label: "Topic",
    type: "text",
    required: true,
    defaultValue: "",
  });
}

interface PromptAppStarter {
  readonly id: string;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly descZh: string;
  readonly descEn: string;
  readonly fields: ReadonlyArray<PromptAppField>;
  readonly templateZh: string;
  readonly templateEn: string;
}

const STARTER_PRESETS: ReadonlyArray<PromptAppStarter> = [
  {
    id: "doc-review",
    nameZh: "文档 / PPT 复核清单",
    nameEn: "Doc / Deck Review Checklist",
    descZh: "按指定红线逐页核对材料、术语与数据一致性",
    descEn: "Audit a deck or document against terminology and factual rules",
    fields: [
      { name: "target", label: "目标文件 / 路径", type: "file", required: true, defaultValue: "" },
      {
        name: "focus",
        label: "重点核查项",
        type: "textarea",
        required: false,
        defaultValue: "术语规范、数据口径一致、结论可执行",
      },
    ],
    templateZh:
      "请逐项复核 {{target}}：\n\n重点核查：{{focus}}\n\n请按「严重程度（P0/P1/P2）+ 具体位置 + 建议改法」输出问题清单。",
    templateEn:
      "Please audit {{target}}.\n\nFocus areas: {{focus}}\n\nOutput findings grouped by severity (P0/P1/P2) with exact locations and concrete fixes.",
  },
  {
    id: "pr-plan-audit",
    nameZh: "方案 / PR 第二视角评审",
    nameEn: "Architecture / PR Second Opinion",
    descZh: "挑出边界漏项、回归风险与更小改动路径",
    descEn: "Surface edge cases, regressions, and simpler designs",
    fields: [
      {
        name: "topic",
        label: "评审对象（PR / 方案）",
        type: "text",
        required: true,
        defaultValue: "",
      },
      {
        name: "strictness",
        label: "评审严格度",
        type: "select",
        required: true,
        options: ["严格挑刺（发布前）", "架构平衡（设计阶段）", "快速扫雷"],
        defaultValue: "严格挑刺（发布前）",
      },
    ],
    templateZh:
      "请以独立第二视角评审「{{topic}}」（严格度：{{strictness}}）。\n\n请重点检查：\n1. 有无破坏性改动或隐藏回归；\n2. 边界状态与回退路径是否闭合；\n3. 有没有更简洁的实现方案。",
    templateEn:
      "Review {{topic}} as an independent second opinion (mode: {{strictness}}).\n\nCheck:\n1. Breaking changes or hidden regressions;\n2. Edge cases and reverse states;\n3. Simpler alternatives.",
  },
  {
    id: "bug-triage",
    nameZh: "问题定位与根因收敛",
    nameEn: "Bug Triage & Root Cause",
    descZh: "结构化提交现象与复现步骤，直接让 Agent 查根因",
    descEn: "Give structured repro steps and constraints for root-cause debugging",
    fields: [
      { name: "symptom", label: "异常现象", type: "textarea", required: true, defaultValue: "" },
      { name: "scope", label: "涉及模块 / 环境", type: "text", required: false, defaultValue: "" },
    ],
    templateZh:
      "异常现象：\n{{symptom}}\n\n涉及范围：{{scope}}\n\n请先定位根因并给出最小修复方案，再列出验证方式。",
    templateEn:
      "Symptom:\n{{symptom}}\n\nScope: {{scope}}\n\nIdentify the root cause first, propose the minimal fix, and specify verification steps.",
  },
];

interface PromptAppInitialDraft {
  readonly openNew: boolean;
  readonly name: string;
  readonly description: string;
  readonly template: string;
}

function readPromptAppDraftSearch(
  search: Record<string, unknown> | undefined,
): PromptAppInitialDraft {
  const name = typeof search?.name === "string" ? search.name.trim() : "";
  const description = typeof search?.desc === "string" ? search.desc.trim() : "";
  const template = typeof search?.template === "string" ? search.template.trim() : "";
  const openNew =
    search?.new === "1" ||
    search?.new === true ||
    search?.new === "true" ||
    name.length > 0 ||
    template.length > 0;
  return { openNew, name, description, template };
}

function extractFieldsFromTemplate(template: string): EditableField[] {
  const seen = new Set<string>();
  const fields: EditableField[] = [];
  for (const match of template.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_-]{0,47})\s*\}\}/g)) {
    const varName = match[1];
    if (!varName || seen.has(varName)) continue;
    seen.add(varName);
    fields.push(
      toEditableField({
        name: TrimmedNonEmptyString.make(varName),
        label: TrimmedNonEmptyString.make(varName),
        type: "text",
        required: true,
        defaultValue: "",
      }),
    );
  }
  return fields.length > 0 ? fields : [emptyField()];
}

export default function PromptAppsRoute() {
  const search = useLocation({
    select: (location) => location.search as Record<string, unknown> | undefined,
  });
  const { activeEnvId, activeComputer, computers, setEnvironment } =
    useActiveFeatureEnvironment("prompt-apps");
  if (!activeEnvId) return null;
  const initialDraft = readPromptAppDraftSearch(search);
  return (
    <PromptAppsContent
      key={`${activeEnvId}:${initialDraft.openNew ? "new" : "list"}:${initialDraft.name}`}
      primaryEnvId={activeEnvId}
      activeComputerName={activeComputer?.name ?? null}
      computers={computers}
      initialDraft={initialDraft}
      onSelectEnvironment={setEnvironment}
    />
  );
}

function PromptAppsContent({
  primaryEnvId,
  activeComputerName,
  computers,
  initialDraft,
  onSelectEnvironment,
}: {
  readonly primaryEnvId: EnvironmentId;
  readonly activeComputerName: string | null;
  readonly computers: ReadonlyArray<SidebarComputer>;
  readonly initialDraft: PromptAppInitialDraft;
  readonly onSelectEnvironment: (nextEnvId: EnvironmentId) => void;
}) {
  const isZh = useIsZhLocale();
  const navigate = useNavigate();
  const allProjects = useProjects();
  const projects = allProjects.filter(
    (p) => p.environmentId === primaryEnvId && p.archivedAt == null && !p.isScratch,
  );
  const { bots } = useBots(primaryEnvId);
  const { handleNewThread, defaultProjectRef } = useHandleNewThread();

  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(null);
  const [apps, setApps] = useState<ReadonlyArray<PromptApp>>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [modeTab, setModeTab] = useState<"run" | "edit">(initialDraft.openNew ? "edit" : "run");

  // Runner state
  const [values, setValues] = useState<Record<string, string>>({});
  const [rendered, setRendered] = useState<string>("");
  const [missingKeys, setMissingKeys] = useState<ReadonlyArray<string>>([]);
  const [copied, setCopied] = useState(false);

  // Editor state
  const [editId, setEditId] = useState("");
  const [editScope, setEditScope] = useState<PromptAppScope>("global");
  const [editName, setEditName] = useState(initialDraft.name);
  const [editDesc, setEditDesc] = useState(initialDraft.description);
  const [editRunMode, setEditRunMode] = useState<PromptAppRunMode>("draft");
  const [editBotId, setEditBotId] = useState<TaskAgentId | null>(null);
  const [editFields, setEditFields] = useState<EditableField[]>(() =>
    initialDraft.template ? extractFieldsFromTemplate(initialDraft.template) : [emptyField()],
  );
  const [editTemplate, setEditTemplate] = useState(
    initialDraft.template || "Help me with {{topic}}.",
  );
  const [saving, setSaving] = useState(false);

  const fetchKey = `${primaryEnvId}:${selectedProjectId ?? "global"}:${reloadTick}`;
  const loading = loadedKey !== fetchKey;

  const reloadApps = () => {
    setReloadTick((n) => n + 1);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads file-based Prompt Apps from server when environment or selected project changes.
  useEffect(() => {
    let active = true;
    void eviePromptAppsRpc
      .list(primaryEnvId, selectedProjectId ? { projectId: selectedProjectId } : {})
      .then((list) => {
        if (!active) return;
        setApps(list);
        setLoadedKey(fetchKey);
        if (list.length > 0) {
          const first = list[0]!;
          setActiveKey((prev) => prev ?? `${first.scope}:${first.id}`);
        }
      })
      .catch(() => {
        if (!active) return;
        setApps([]);
        setLoadedKey(fetchKey);
      });
    return () => {
      active = false;
    };
  }, [fetchKey, primaryEnvId, selectedProjectId]);

  const activeApp = apps.find((app) => `${app.scope}:${app.id}` === activeKey) ?? null;

  const selectAppForRun = (app: PromptApp) => {
    setActiveKey(`${app.scope}:${app.id}`);
    setModeTab("run");
    const defaults: Record<string, string> = {};
    for (const f of app.fields) {
      defaults[f.name] = f.defaultValue ?? "";
    }
    setValues(defaults);
    setRendered("");
    setMissingKeys([]);
  };

  const openEditorForApp = (app: PromptApp | null) => {
    setModeTab("edit");
    if (!app) {
      setEditId("");
      setEditScope(selectedProjectId ? "project" : "global");
      setEditName("");
      setEditDesc("");
      setEditRunMode("draft");
      setEditBotId(null);
      setEditFields([emptyField()]);
      setEditTemplate("Please analyze {{topic}} and list concrete next steps.");
      return;
    }
    setEditId(app.id);
    setEditScope(app.scope);
    setEditName(app.name);
    setEditDesc(app.description);
    setEditRunMode(app.mode);
    setEditBotId(app.botId ?? null);
    setEditFields(app.fields.map(toEditableField));
    setEditTemplate(app.template);
  };

  const openEditorFromStarter = (starter: PromptAppStarter) => {
    setModeTab("edit");
    setEditId("");
    setEditScope(selectedProjectId ? "project" : "global");
    setEditName(zhEn(isZh, starter.nameZh, starter.nameEn));
    setEditDesc(zhEn(isZh, starter.descZh, starter.descEn));
    setEditRunMode("draft");
    setEditBotId(null);
    setEditFields(starter.fields.map(toEditableField));
    setEditTemplate(zhEn(isZh, starter.templateZh, starter.templateEn));
  };

  const handleRenderPreview = async () => {
    if (!primaryEnvId || !activeApp) return;
    try {
      const res = await eviePromptAppsRpc.render(primaryEnvId, {
        id: activeApp.id,
        scope: activeApp.scope,
        ...(activeApp.projectId ? { projectId: activeApp.projectId } : {}),
        values,
      });
      setRendered(res.rendered);
      setMissingKeys(res.missingRequired);
      return res.rendered;
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "渲染失败", "Render failed"),
        description: err instanceof Error ? err.message : undefined,
      });
      return null;
    }
  };

  const handleLaunch = async () => {
    const prompt = (await handleRenderPreview()) ?? rendered;
    if (!prompt || !primaryEnvId) return;
    if (activeApp?.mode === "bot" && activeApp.botId) {
      const targetBot = bots.find((b) => b.agent.id === activeApp.botId);
      if (targetBot) {
        useComposerDraftStore
          .getState()
          .setPrompt(scopeThreadRef(primaryEnvId, targetBot.threadId), prompt);
        toastManager.add({
          type: "success",
          title: zhEn(
            isZh,
            `已填入 ${targetBot.agent.name} 的输入框`,
            `Prefilled prompt for ${targetBot.agent.name}`,
          ),
        });
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: primaryEnvId, threadId: targetBot.threadId },
        });
        return;
      }
    }
    const targetProject =
      selectedProjectId && primaryEnvId
        ? scopeProjectRef(primaryEnvId, selectedProjectId)
        : ((defaultProjectRef?.environmentId === primaryEnvId ? defaultProjectRef : null) ??
          (projects[0] ? scopeProjectRef(projects[0].environmentId, projects[0].id) : null));
    if (!targetProject) {
      void navigator.clipboard?.writeText(prompt);
      toastManager.add({
        type: "info",
        title: zhEn(isZh, "已复制到剪贴板", "Prompt copied to clipboard"),
      });
      return;
    }
    await handleNewThread(targetProject, { prompt });
  };

  const handleSave = async () => {
    if (!primaryEnvId || !editName.trim() || !editTemplate.trim()) return;
    if (editScope === "project" && !selectedProjectId) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "请先选择项目", "Select a project first"),
      });
      return;
    }
    setSaving(true);
    try {
      const saved = await eviePromptAppsRpc.save(primaryEnvId, {
        ...(editId.trim() ? { id: editId.trim() } : {}),
        scope: editScope,
        ...(editScope === "project" && selectedProjectId ? { projectId: selectedProjectId } : {}),
        name: TrimmedNonEmptyString.make(editName.trim()),
        description: editDesc.trim(),
        mode: editRunMode,
        botId: editRunMode === "bot" ? editBotId : null,
        fields: editFields
          .filter((f) => f.name.trim().length > 0)
          .map(({ rowKey: _rowKey, optionsText, ...rest }) => {
            if (rest.type !== "select") {
              const { options: _unused, ...nonSelect } = rest;
              return nonSelect;
            }
            const parsedOptions = optionsText
              .split(/[,，]/u)
              .map((item) => item.trim())
              .filter((item) => item.length > 0);
            return {
              ...rest,
              ...(parsedOptions.length > 0 ? { options: parsedOptions } : {}),
            };
          }),
        template: TrimmedNonEmptyString.make(editTemplate.trim()),
      });
      reloadApps();
      selectAppForRun(saved);
      toastManager.add({
        type: "success",
        title: zhEn(isZh, `已保存模板 ${saved.name}`, `Saved Prompt App "${saved.name}"`),
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: zhEn(isZh, "保存失败", "Save failed"),
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (app: PromptApp) => {
    if (!primaryEnvId) return;
    await eviePromptAppsRpc.remove(primaryEnvId, {
      id: app.id,
      scope: app.scope,
      ...(app.projectId ? { projectId: app.projectId } : {}),
    });
    setActiveKey(null);
    reloadApps();
  };

  return (
    <SidebarInset>
      <div
        data-testid="evie-prompt-apps-page"
        className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
      >
        <WorkspacePageHeader
          electron={isElectron}
          className="justify-between gap-3 border-b border-border/60"
        >
          <div className="flex items-center gap-2.5 [-webkit-app-region:no-drag]">
            <SparklesIcon className="size-4 text-foreground/75" aria-hidden />
            <h1 className="text-sm font-medium">
              {zhEn(isZh, "提示词应用 (Prompt Apps)", "Prompt Apps")}
            </h1>
            <span className="text-xs text-muted-foreground">
              {zhEn(isZh, "~/.evie/prompt-apps · 可 Git 共享", "~/.evie/prompt-apps · Markdown")}
            </span>
          </div>
          <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
            <ComputerSwitcherPill
              computers={computers}
              activeEnvId={primaryEnvId}
              onChange={onSelectEnvironment}
            />
            <select
              aria-label={zhEn(isZh, "项目范围", "Project scope")}
              value={selectedProjectId ?? ""}
              onChange={(e) =>
                setSelectedProjectId(e.target.value ? (e.target.value as ProjectId) : null)
              }
              className="rounded-md border border-border/70 bg-background px-2 py-1 text-xs outline-none"
            >
              <option value="">{zhEn(isZh, "仅全局模板", "Global only")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <Button
              size="xs"
              data-testid="prompt-apps-new-btn"
              onClick={() => openEditorForApp(null)}
            >
              <PlusIcon className="mr-1 size-3.5" aria-hidden />
              {zhEn(isZh, "新建应用", "New App")}
            </Button>
          </div>
        </WorkspacePageHeader>

        {modeTab !== "edit" && apps.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6 scrollbar-gutter-both">
            {loading ? (
              <p className="text-xs text-muted-foreground">
                {zhEn(isZh, "读取模板中…", "Loading templates…")}
              </p>
            ) : (
              <div
                data-testid="prompt-apps-empty-state"
                className="flex w-full max-w-xl flex-col items-center gap-5 text-center"
              >
                <div className="flex size-11 items-center justify-center rounded-2xl border border-border/70 bg-muted/45 text-foreground/75">
                  <SparklesIcon className="size-5" aria-hidden />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-sm font-medium text-foreground">
                    {computers.length > 1 && activeComputerName
                      ? zhEn(
                          isZh,
                          `${activeComputerName} 还没有提示词模板`,
                          `No Prompt Apps on ${activeComputerName} yet`,
                        )
                      : zhEn(isZh, "还没有提示词模板", "No Prompt Apps yet")}
                  </h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {zhEn(
                      isZh,
                      "把常重复发送的长指令、评审清单做成带变量的表单小程序，保存为 ~/.evie/prompt-apps/*.md，填几个空就能一键开跑。",
                      "Turn repeated prompts or checklists into form-driven Markdown apps saved in ~/.evie/prompt-apps/*.md.",
                    )}
                  </p>
                </div>

                <Button
                  size="sm"
                  data-testid="prompt-apps-empty-create-btn"
                  onClick={() => openEditorForApp(null)}
                >
                  <PlusIcon className="mr-1.5 size-3.5" aria-hidden />
                  {zhEn(isZh, "新建空白模板", "New Blank Template")}
                </Button>

                <div className="w-full space-y-2 pt-2 text-left">
                  <p className="text-center text-[11px] font-medium text-muted-foreground">
                    {zhEn(isZh, "或从示例快速开始（点击可自由修改）", "Or start from a preset")}
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {STARTER_PRESETS.map((starter) => (
                      <button
                        key={starter.id}
                        type="button"
                        onClick={() => openEditorFromStarter(starter)}
                        className="flex cursor-pointer flex-col gap-1 rounded-xl border border-border/70 bg-card/60 p-3 text-left transition-colors hover:border-foreground/25 hover:bg-accent/40"
                      >
                        <span className="text-xs font-medium text-foreground">
                          {zhEn(isZh, starter.nameZh, starter.nameEn)}
                        </span>
                        <span className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                          {zhEn(isZh, starter.descZh, starter.descEn)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <aside className="w-72 shrink-0 overflow-y-auto border-r border-border bg-muted/20 p-3">
              {loading && apps.length === 0 ? (
                <p className="p-2 text-xs text-muted-foreground">
                  {zhEn(isZh, "读取模板中…", "Loading templates…")}
                </p>
              ) : apps.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/70 bg-background/60 p-4 text-center text-xs text-muted-foreground">
                  {zhEn(
                    isZh,
                    "保存右侧模板后，会出现在这里供随时填写运行。",
                    "Saved templates will appear here ready to run.",
                  )}
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {apps.map((app) => {
                    const key = `${app.scope}:${app.id}`;
                    const selected = key === activeKey;
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => selectAppForRun(app)}
                          className={`flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                            selected
                              ? "border-foreground/25 bg-accent/60 text-foreground"
                              : "border-transparent hover:bg-accent/35 text-muted-foreground"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-foreground">{app.name}</span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                              {app.scope === "project"
                                ? zhEn(isZh, "项目", "Project")
                                : zhEn(isZh, "全局", "Global")}
                            </span>
                          </div>
                          {app.description ? (
                            <span className="line-clamp-1 text-[11px] text-muted-foreground">
                              {app.description}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            <main className="min-w-0 flex-1 overflow-y-auto p-6 scrollbar-gutter-both">
              {modeTab === "edit" ? (
                <div className="mx-auto max-w-2xl space-y-4 text-xs">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">
                      {editId
                        ? zhEn(isZh, "编辑 Prompt App", "Edit Prompt App")
                        : zhEn(isZh, "创建 Prompt App", "Create Prompt App")}
                    </h2>
                    <Button size="xs" variant="ghost" onClick={() => setModeTab("run")}>
                      {activeApp
                        ? zhEn(isZh, "返回运行", "Back to Runner")
                        : zhEn(isZh, "取消", "Cancel")}
                    </Button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-muted-foreground">{zhEn(isZh, "名称", "Name")}</span>
                      <Input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder={zhEn(isZh, "如：发布前自检", "e.g. Release Checklist")}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">
                        {zhEn(isZh, "保存位置", "Scope")}
                      </span>
                      <select
                        value={editScope}
                        onChange={(e) => setEditScope(e.target.value as PromptAppScope)}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                      >
                        <option value="global">
                          {zhEn(isZh, "全局 (~/.evie/prompt-apps)", "Global")}
                        </option>
                        <option value="project" disabled={!selectedProjectId}>
                          {zhEn(
                            isZh,
                            "当前项目 (.evie/prompt-apps)",
                            "Project (.evie/prompt-apps)",
                          )}
                        </option>
                      </select>
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-muted-foreground">
                      {zhEn(isZh, "简介", "Description")}
                    </span>
                    <Input
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      placeholder={zhEn(isZh, "一句话说明适用场景", "Short description")}
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-muted-foreground">
                        {zhEn(isZh, "启动方式", "Launch mode")}
                      </span>
                      <select
                        value={editRunMode}
                        onChange={(e) => setEditRunMode(e.target.value as PromptAppRunMode)}
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                      >
                        <option value="draft">
                          {zhEn(isZh, "新建对话草稿", "New Chat Thread")}
                        </option>
                        <option value="bot">{zhEn(isZh, "指定 Bot 对话", "Bound Bot Chat")}</option>
                        <option value="automation">
                          {zhEn(isZh, "任务模板", "Task / Routine")}
                        </option>
                      </select>
                    </label>
                    {editRunMode === "bot" ? (
                      <label className="space-y-1">
                        <span className="text-muted-foreground">
                          {zhEn(isZh, "绑定 Bot", "Target Bot")}
                        </span>
                        <select
                          value={editBotId ?? ""}
                          onChange={(e) =>
                            setEditBotId(e.target.value ? (e.target.value as TaskAgentId) : null)
                          }
                          className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                        >
                          <option value="">{zhEn(isZh, "选择 Bot", "Pick a Bot")}</option>
                          {bots.map((b) => (
                            <option key={b.agent.id} value={b.agent.id}>
                              {b.agent.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>

                  <div className="space-y-2 rounded-xl border border-border/70 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">
                        {zhEn(
                          isZh,
                          "表单变量（模板中用 {{变量名}} 引用）",
                          "Form Fields ({{name}})",
                        )}
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setEditFields((prev) => [...prev, emptyField()])}
                      >
                        <PlusIcon className="mr-1 size-3" aria-hidden />
                        {zhEn(isZh, "加字段", "Add field")}
                      </Button>
                    </div>
                    {editFields.map((field) => (
                      <div key={field.rowKey} className="space-y-1.5">
                        <div className="grid grid-cols-12 items-center gap-2">
                          <Input
                            className="col-span-3 h-7 text-xs"
                            value={field.name}
                            placeholder="key"
                            onChange={(e) =>
                              setEditFields((prev) =>
                                prev.map((f) =>
                                  f.rowKey === field.rowKey ? { ...f, name: e.target.value } : f,
                                ),
                              )
                            }
                          />
                          <Input
                            className="col-span-4 h-7 text-xs"
                            value={field.label}
                            placeholder={zhEn(isZh, "显示标签", "Label")}
                            onChange={(e) =>
                              setEditFields((prev) =>
                                prev.map((f) =>
                                  f.rowKey === field.rowKey ? { ...f, label: e.target.value } : f,
                                ),
                              )
                            }
                          />
                          <select
                            className="col-span-3 h-7 rounded-md border border-border bg-background px-1.5 text-xs"
                            value={field.type}
                            onChange={(e) =>
                              setEditFields((prev) =>
                                prev.map((f) =>
                                  f.rowKey === field.rowKey
                                    ? { ...f, type: e.target.value as PromptAppField["type"] }
                                    : f,
                                ),
                              )
                            }
                          >
                            <option value="text">Text</option>
                            <option value="textarea">Textarea</option>
                            <option value="select">Select</option>
                            <option value="number">Number</option>
                            <option value="file">File</option>
                          </select>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            className="col-span-2"
                            onClick={() =>
                              setEditFields((prev) => prev.filter((f) => f.rowKey !== field.rowKey))
                            }
                          >
                            <Trash2Icon className="size-3.5" aria-hidden />
                          </Button>
                        </div>
                        {field.type === "select" ? (
                          <Input
                            className="h-7 text-xs"
                            value={field.optionsText}
                            placeholder={zhEn(
                              isZh,
                              "下拉选项，用逗号分隔（如：高, 中, 低）",
                              "Comma-separated options (e.g. High, Medium, Low)",
                            )}
                            onChange={(e) => {
                              const optionsText = e.target.value;
                              setEditFields((prev) =>
                                prev.map((f) =>
                                  f.rowKey === field.rowKey ? { ...f, optionsText } : f,
                                ),
                              );
                            }}
                          />
                        ) : null}
                      </div>
                    ))}
                  </div>

                  <label className="block space-y-1">
                    <span className="font-medium">
                      {zhEn(isZh, "Markdown 提示词模板", "Markdown Prompt Template")}
                    </span>
                    <Textarea
                      rows={8}
                      value={editTemplate}
                      onChange={(e) => setEditTemplate(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </label>

                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      disabled={saving || !editName.trim()}
                      onClick={() => void handleSave()}
                    >
                      <SaveIcon className="mr-1.5 size-3.5" aria-hidden />
                      {saving
                        ? zhEn(isZh, "保存中…", "Saving…")
                        : zhEn(isZh, "保存为 .md", "Save .md")}
                    </Button>
                  </div>
                </div>
              ) : activeApp ? (
                <div className="mx-auto max-w-2xl space-y-5 text-xs">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h2 className="text-base font-semibold text-foreground">{activeApp.name}</h2>
                      {activeApp.description ? (
                        <p className="mt-0.5 text-muted-foreground">{activeApp.description}</p>
                      ) : null}
                      <p className="mt-1 flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                        <FileTextIcon className="size-3" aria-hidden />
                        {activeApp.filePath}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => openEditorForApp(activeApp)}
                      >
                        {zhEn(isZh, "编辑", "Edit")}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => void handleDelete(activeApp)}
                      >
                        <Trash2Icon className="size-3.5 text-destructive" aria-hidden />
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-xl border border-border/70 bg-card/45 p-4">
                    {activeApp.fields.map((field) => (
                      <label key={field.name} className="block space-y-1">
                        <span className="font-medium text-foreground">
                          {field.label}
                          {field.required ? <span className="ml-1 text-destructive">*</span> : null}
                        </span>
                        {field.type === "textarea" ? (
                          <Textarea
                            rows={3}
                            value={values[field.name] ?? ""}
                            placeholder={field.placeholder ?? ""}
                            onChange={(e) =>
                              setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                            }
                          />
                        ) : field.type === "select" && field.options && field.options.length > 0 ? (
                          <select
                            value={values[field.name] ?? field.defaultValue ?? ""}
                            onChange={(e) =>
                              setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                            }
                            className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
                          >
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Input
                            type={field.type === "number" ? "number" : "text"}
                            value={values[field.name] ?? ""}
                            placeholder={field.placeholder ?? ""}
                            onChange={(e) =>
                              setValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                            }
                          />
                        )}
                      </label>
                    ))}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void handleRenderPreview()}
                      >
                        {zhEn(isZh, "预览提示词", "Preview")}
                      </Button>
                      <Button size="xs" onClick={() => void handleLaunch()}>
                        <PlayIcon className="mr-1 size-3" aria-hidden />
                        {zhEn(isZh, "运行 Prompt App", "Launch")}
                      </Button>
                    </div>
                  </div>

                  {missingKeys.length > 0 ? (
                    <p className="text-destructive">
                      {zhEn(isZh, "缺少必填字段：", "Missing required fields: ")}
                      {missingKeys.join(", ")}
                    </p>
                  ) : null}

                  {rendered ? (
                    <div className="space-y-2 rounded-xl border border-border/70 bg-muted/30 p-3.5">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">
                          {zhEn(isZh, "渲染结果预览", "Rendered prompt")}
                        </span>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            void navigator.clipboard?.writeText(rendered);
                            setCopied(true);
                            window.setTimeout(() => setCopied(false), 1500);
                          }}
                        >
                          {copied ? (
                            <CheckIcon className="mr-1 size-3 text-emerald-500" aria-hidden />
                          ) : (
                            <CopyIcon className="mr-1 size-3" aria-hidden />
                          )}
                          {copied ? zhEn(isZh, "已复制", "Copied") : zhEn(isZh, "复制", "Copy")}
                        </Button>
                      </div>
                      <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-foreground">
                        {rendered}
                      </pre>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  {zhEn(
                    isZh,
                    "选择左侧 Prompt App 或新建一个表单模板",
                    "Pick a Prompt App or create one",
                  )}
                </div>
              )}
            </main>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}
