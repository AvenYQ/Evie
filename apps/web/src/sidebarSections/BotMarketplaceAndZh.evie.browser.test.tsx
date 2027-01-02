import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import { BotCockpitContent } from "@t3tools/tasks-web/botInspector";
import { BotMarketplaceSection, BotWorkspaceField } from "@t3tools/tasks-web/botStudio";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { TooltipProvider } from "../components/ui/tooltip";

function makeTestBot(): Bot {
  const agentId = TaskAgentId.make("bot:vave");
  const projectId = ProjectId.make("proj-auto");
  return {
    agent: {
      id: agentId,
      projectId,
      name: "VAVE 降本专家",
      enabled: true,
      startStatuses: ["todo"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: "VAVE 价值工程与降本专家",
        instructions:
          "你是专注 VAVE（价值分析与价值工程）的资深降本专家，协助推进产品 BOM 降本、物料替代与工艺优化。",
        modelSelection: {
          instanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
        },
        runtimeMode: "full-access",
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      archivedAt: null,
    },
    threadId: ThreadId.make("thread-bot-vave"),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "capsule",
      color: "coral",
      accessory: "none",
      avatarEngine: "openbot-fluffy",
      avatarIcon: "shield",
      avatarColor: "#D97757",
    },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

function MarketplaceHarness({
  onSelect,
  onQuickCreate,
}: {
  readonly onSelect: (id: string) => void;
  readonly onQuickCreate: (id: string) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [category, setCategory] = useState<
    "all" | "featured" | "engineering" | "operations" | "research" | "personal"
  >("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  return (
    <div style={{ width: 820, padding: 24, background: "var(--background)" }}>
      <BotMarketplaceSection
        activeBlueprintId={activeId}
        category={category}
        query={query}
        expanded={expanded}
        editable
        canQuickCreate
        onCategoryChange={(next) => {
          setCategory(next);
          if (next !== "all") setExpanded(true);
        }}
        onQueryChange={setQuery}
        onToggleExpanded={() => setExpanded((prev) => !prev)}
        onSelect={(blueprint) => {
          setActiveId(blueprint.id);
          onSelect(blueprint.id);
        }}
        onQuickCreate={(blueprint) => onQuickCreate(blueprint.id)}
      />
    </div>
  );
}

describe("Evie Bot Marketplace & Chinese cockpit localization", () => {
  it("renders #1 Bot Builder hero card, categories, search, and Chinese copy in Bot Marketplace", async () => {
    await page.viewport(1280, 960);
    const onSelect = vi.fn();
    const onQuickCreate = vi.fn();

    await using screen = await render(
      <MarketplaceHarness onSelect={onSelect} onQuickCreate={onQuickCreate} />,
      { locale: "zh", router: "/bots" },
    );

    const marketplace = screen.getByTestId("bot-marketplace");
    await expect.element(marketplace).toBeVisible();
    await expect.element(screen.getByText("Bot 市场")).toBeVisible();
    await expect.element(screen.getByTestId("studio-blueprint-bot-builder")).toBeVisible();
    await expect.element(screen.getByText("Bot 创建师")).toBeVisible();
    await expect.element(screen.getByText("直接创建并对话")).toBeVisible();

    // Quick-creating #1 Bot Builder works directly from the hero card.
    await userEvent.click(screen.getByTestId("studio-blueprint-quick-create-bot-builder"));
    expect(onQuickCreate).toHaveBeenCalledWith("bot-builder");

    // Expanding shows the rest of the 16-template catalog.
    await userEvent.click(screen.getByTestId("bot-marketplace-toggle-all"));
    await expect.element(screen.getByTestId("studio-blueprint-life-advisor")).toBeVisible();

    // Category filter narrows cleanly to Engineering templates.
    await userEvent.click(screen.getByRole("tab", { name: "工程研发" }));
    await expect.element(screen.getByTestId("studio-blueprint-code-reviewer")).toBeVisible();
    await expect.element(screen.getByTestId("studio-blueprint-toolsmith")).toBeVisible();
    expect(
      screen.container.querySelector('[data-testid="studio-blueprint-life-advisor"]'),
    ).toBeNull();
  });

  it("renders Bot Cockpit completely in Chinese with 记忆 instead of 内存 and a calm minimalist Overview", async () => {
    await page.viewport(1280, 900);
    const envId = EnvironmentId.make("local");
    const bot = makeTestBot();

    await using screen = await render(
      <div style={{ width: 420, height: 780, border: "1px solid var(--border)" }}>
        <TooltipProvider>
          <BotCockpitContent environmentId={envId} bot={bot} />
        </TooltipProvider>
      </div>,
      { locale: "zh", router: `/${envId}/${bot.threadId}` },
    );

    const panel = screen.getByTestId("bot-inspector-panel");
    await expect.element(panel).toBeVisible();

    const overviewText = panel.element().textContent ?? "";
    // Overview stays calm and beginner-friendly with zero sibling-tab duplication.
    expect(overviewText).toContain("概览");
    expect(overviewText).toContain("任务");
    expect(overviewText).toContain("记忆");
    expect(overviewText).toContain("文件与设定");
    expect(overviewText).toContain("指令");
    expect(overviewText).toContain("基本设置");
    expect(overviewText).toContain("工作区");
    expect(overviewText).toContain("模型");
    expect(overviewText).toContain("权限");
    expect(overviewText).toContain("编辑");
    expect(overviewText).toContain("修改头像与完整设置");

    // Overview must NOT dump Tasks, Memory, Routines, Soul jargon, or trailing arrows.
    for (const forbiddenOnOverview of [
      "内存",
      "→",
      "文件与灵魂",
      "任务与进度",
      "长期记忆",
      "定时例程",
      "灵魂设定",
      "从对话提炼",
      "锁定规则",
      "No project",
      "Overview",
      "Files & Soul",
      "Files & Setup",
      "Basic settings",
      "Routines",
      "Explorer",
    ]) {
      expect(
        overviewText,
        `Cockpit Overview should not contain "${forbiddenOnOverview}" in zh locale`,
      ).not.toContain(forbiddenOnOverview);
    }

    // Sibling tabs hold their own focused controls cleanly in Chinese with progressive disclosure.
    await userEvent.click(screen.getByTestId("bot-inspector-tab-tasks"));
    const tasksText = panel.element().textContent ?? "";
    expect(tasksText).toContain("定时任务");
    expect(tasksText).not.toContain("定时例程");
    expect(tasksText).not.toContain("Scheduled tasks");

    await userEvent.click(screen.getByTestId("bot-inspector-tab-memory"));
    const memoryText = panel.element().textContent ?? "";
    expect(memoryText).toContain("从对话提炼");
    expect(memoryText).toContain("更多选项");
    expect(memoryText).not.toContain("内存");
    expect(memoryText).not.toContain("MEMORY.md");
    expect(memoryText).not.toContain("Extract from chat");
    // Progressive disclosure: with < 4 memories, filter pill rows and advanced tools stay hidden until requested.
    expect(panel.element().querySelector('[data-testid="bot-memory-scope-filter-all"]')).toBeNull();
    expect(panel.element().querySelector('[data-testid="bot-memory-draft-scope"]')).toBeNull();
    expect(panel.element().querySelector('[data-testid="bot-memory-tools-bar"]')).toBeNull();

    // Typing in the inline add-memory input reveals the aligned 3-way scope bar cleanly.
    const memoryInput = screen.getByPlaceholder("告诉它要记住什么…");
    await userEvent.fill(memoryInput, "汇报优先给结论");
    await expect.element(screen.getByTestId("bot-memory-draft-scope")).toBeVisible();
    await userEvent.clear(memoryInput);
    expect(panel.element().querySelector('[data-testid="bot-memory-draft-scope"]')).toBeNull();

    // Clicking "更多选项" reveals capacity & search/audit tools on demand without layout-shift click loss.
    await userEvent.click(screen.getByTestId("bot-memory-more-tools-toggle"));
    await expect.element(screen.getByTestId("bot-memory-tools-bar")).toBeVisible();
    expect(panel.element().textContent ?? "").toContain("记忆容量");

    await userEvent.click(screen.getByTestId("bot-inspector-tab-materials"));
    const materialsText = panel.element().textContent ?? "";
    expect(materialsText).toContain("指令");
    expect(materialsText).toContain("工作区");
    expect(materialsText).toContain("技能");
    expect(materialsText).not.toContain("灵魂设定");
    expect(materialsText).not.toContain("SOUL.md");
  });

  it("renders Bot Workspace picker in Chinese with General sandbox, private workspaces, and inline creation actions", async () => {
    await page.viewport(1280, 900);
    const envId = EnvironmentId.make("local");
    const scratchId = ProjectId.make("proj-scratch");
    const autoId = ProjectId.make("proj-auto");
    const desktopId = ProjectId.make("proj-desktop");
    const print3dId = ProjectId.make("proj-3d");
    const privateId = ProjectId.make("proj-private-notes");
    const onCreatePrivate = vi.fn();
    const onPickFolder = vi.fn();

    const makeOption = (
      id: ProjectId,
      name: string,
      workspaceRoot: string,
      extra?: { readonly isScratch?: boolean; readonly isPrivateBotWorkspace?: boolean },
    ) => ({
      environmentId: envId,
      id,
      name,
      workspaceRoot,
      favicon: { environmentId: envId, title: name, workspaceRoot },
      groupKey: `${envId}\0${id}`,
      pickId: id,
      ...extra,
    });

    function WorkspaceHarness() {
      const [options, setOptions] = useState(() => [
        makeOption(autoId, "汽车开关工程", "/Users/alex/Work/auto-switch"),
        makeOption(desktopId, "Desktop", "/Users/alex/Desktop"),
        makeOption(print3dId, "3D 打印", "/Users/alex/Work/3d-print"),
        makeOption(scratchId, "No project", "/Users/alex/.evie/scratch", { isScratch: true }),
      ]);
      const [selectedId, setSelectedId] = useState<ProjectId>(scratchId);
      const selected = options.find((item) => item.id === selectedId);
      return (
        <div
          style={{
            width: 820,
            padding: 32,
            background: "var(--background)",
            minHeight: 480,
          }}
        >
          <div className="grid divide-y divide-border/50 rounded-2xl border border-border/60 bg-card/45 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="flex flex-col gap-1.5 p-3.5">
              <span className="text-2xs font-medium text-muted-foreground">模型</span>
              <span className="text-sm text-foreground">4 Neon · Medium</span>
            </div>
            <div className="flex flex-col gap-1.5 p-3.5">
              <span className="text-2xs font-medium text-muted-foreground">权限</span>
              <span className="text-sm text-foreground">完全访问</span>
            </div>
            <TooltipProvider>
              <BotWorkspaceField
                projectOptions={options}
                selectedProject={selected}
                selectedProjectOption={selected}
                projectId={selectedId}
                editable
                creatingWorkspace={false}
                canCreateWorkspace
                canPickLocalFolder
                onSelectProject={setSelectedId}
                onCreatePrivateWorkspace={() => {
                  onCreatePrivate();
                  setOptions((current) => [
                    ...current,
                    makeOption(
                      privateId,
                      "Bot 创建师",
                      "/Users/alex/.evie/bot-workspaces/Bot-创建师",
                      { isPrivateBotWorkspace: true },
                    ),
                  ]);
                  setSelectedId(privateId);
                }}
                onPickLocalFolder={onPickFolder}
              />
            </TooltipProvider>
          </div>
        </div>
      );
    }

    await using screen = await render(<WorkspaceHarness />, { locale: "zh", router: "/bots" });

    // Defaults cleanly to General sandbox in Chinese (never raw English "No project").
    const field = screen.getByTestId("bot-workspace-field");
    await expect.element(field).toBeVisible();
    expect(field.element().textContent ?? "").toContain("通用沙盒");
    expect(field.element().textContent ?? "").toContain("在通用沙盒运行，不绑定具体项目");
    expect(field.element().textContent ?? "").not.toContain("No project");

    // Open the workspace dropdown and verify Chinese sections & actions.
    await userEvent.click(screen.getByTestId("bot-workspace-select"));
    await expect.element(screen.getByText("通用沙盒（不绑定项目）")).toBeVisible();
    await expect.element(screen.getByTestId("bot-workspace-create-private")).toBeVisible();
    await expect.element(screen.getByTestId("bot-workspace-pick-folder")).toBeVisible();

    const popupText = document.body.textContent ?? "";
    expect(popupText).toContain("通用沙盒（不绑定项目）");
    expect(popupText).toContain("汽车开关工程");
    expect(popupText).toContain("新建专属工作区");
    expect(popupText).toContain("选择本地文件夹…");
    expect(popupText).not.toContain("No project");

    // Clicking "新建专属工作区" creates and selects a private workspace with the 专属 badge.
    await userEvent.click(screen.getByTestId("bot-workspace-create-private"));
    expect(onCreatePrivate).toHaveBeenCalledOnce();
    await expect
      .element(screen.getByTestId("bot-workspace-select").getByText("专属"))
      .toBeVisible();
    const afterCreateText = field.element().textContent ?? "";
    expect(afterCreateText).toContain("Bot 创建师");
    expect(afterCreateText).toContain("专属 · 不占用左侧项目栏");
    expect(afterCreateText).toContain("~/.evie/bot-workspaces/Bot-创建师");

    // Re-open the dropdown to confirm the new "专属工作区" group renders cleanly above "项目".
    await userEvent.click(screen.getByTestId("bot-workspace-select"));
    await expect.element(screen.getByText("专属工作区")).toBeVisible();
  });
});
