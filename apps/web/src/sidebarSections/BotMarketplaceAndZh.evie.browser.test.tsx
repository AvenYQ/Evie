import "../index.css";
import "../weft/weft.css";

import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import { BotCockpitContent } from "@t3tools/tasks-web/botInspector";
import { BotMarketplaceSection } from "@t3tools/tasks-web/botStudio";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { TooltipProvider } from "../components/ui/tooltip";
import { initializeI18n } from "../i18n/initializeI18n";

initializeI18n();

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

  it("renders Bot Cockpit completely in Chinese with 记忆 instead of 内存", async () => {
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

    const text = panel.element().textContent ?? "";
    // Every primary Chinese label is rendered.
    expect(text).toContain("概览");
    expect(text).toContain("任务");
    expect(text).toContain("记忆");
    expect(text).toContain("文件与灵魂");
    expect(text).toContain("任务与进度");
    expect(text).toContain("长期记忆");
    expect(text).toContain("定时例程");
    expect(text).toContain("灵魂设定");
    expect(text).toContain("从对话提炼");
    expect(text).toContain("锁定规则");

    // No untranslated English UI strings and no RAM "内存" mistranslation.
    for (const forbidden of [
      "内存",
      "Overview",
      "Files & Soul",
      "Tasks & Progress",
      "Routines",
      "Explorer",
      "Extract from chat",
      "Lock rule",
      "Create routine",
      "No saved facts yet",
      "No scheduled routines yet",
    ]) {
      expect(text, `Cockpit should not contain "${forbidden}" in zh locale`).not.toContain(
        forbidden,
      );
    }
  });
});
