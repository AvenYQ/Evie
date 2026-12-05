import "../index.css";
import "../weft/weft.css";

import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import { BotAvatar } from "@t3tools/tasks-web/bots";
import { BotCockpitContent } from "@t3tools/tasks-web/botInspector";
import { BotMountedFolders } from "@t3tools/tasks-web/botStudio";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { TooltipProvider } from "../components/ui/tooltip";
import { initializeI18n } from "../i18n/initializeI18n";

initializeI18n();

const AVATAR_STATES = ["idle", "thinking", "working", "waiting", "done", "blocked"] as const;

function makeBot(id: string, name: string, avatarIcon: string, avatarColor: string): Bot {
  const agentId = TaskAgentId.make(id);
  const projectId = ProjectId.make("proj-auto");
  return {
    agent: {
      id: agentId,
      projectId,
      name,
      enabled: true,
      startStatuses: ["todo"],
      startTags: [`bot:${agentId}`],
      startRunStatuses: [],
      config: {
        role: "自动化研发与审校专家",
        instructions: "协助推进核心研发、文本审校与知识库协同。",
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
    threadId: ThreadId.make(`thread-${id}`),
    projectId,
    allowedProjectIds: [projectId],
    appearance: {
      shape: "capsule",
      color: "purple",
      accessory: "none",
      avatarEngine: "openbot-fluffy",
      avatarIcon,
      avatarColor,
    },
    memoryMode: "evie",
    chatHasTasks: false,
    activeTaskRunThreadIds: [],
  };
}

describe("Evie Bot avatar pure poses, mounted folders, and cockpit polish", () => {
  it("renders all 6 task states in OpenBot fluffy and Grok 3D without ribbons or floating marks", async () => {
    await page.viewport(920, 440);
    document.documentElement.classList.add("dark");

    try {
      await using screen = await render(
        <div
          style={{
            width: 880,
            padding: 24,
            background: "#161618",
            color: "#f5f5f5",
          }}
          className="flex flex-col gap-5"
        >
          <div className="flex flex-col gap-2">
            <div className="text-xs font-medium text-muted-foreground">
              OpenBot Fluffy (Pure Character Poses — Zero Ribbons / Marks)
            </div>
            <div className="grid grid-cols-6 gap-3">
              {AVATAR_STATES.map((state) => (
                <div
                  key={`ob-${state}`}
                  className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card p-3"
                >
                  <BotAvatar
                    botId={`bot-ob-${state}`}
                    appearance={{
                      shape: "capsule",
                      color: "purple",
                      accessory: "none",
                      avatarEngine: "openbot-fluffy",
                      avatarIcon: "cloud",
                      avatarColor: "#8B6CE8",
                    }}
                    size={76}
                    state={state}
                    live
                  />
                  <span className="text-xs text-foreground">{state}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="text-xs font-medium text-muted-foreground">
              Grok 3D (Pure Body & Eye States — Zero Dots / Orbit Morphs)
            </div>
            <div className="grid grid-cols-6 gap-3">
              {AVATAR_STATES.map((state) => (
                <div
                  key={`gk-${state}`}
                  className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card p-3"
                >
                  <BotAvatar
                    botId={`bot-gk-${state}`}
                    appearance={{
                      shape: "capsule",
                      color: "blue",
                      accessory: "none",
                      avatarEngine: "grok",
                      avatarIcon: "cloud",
                      avatarColor: "#4A86E8",
                    }}
                    size={76}
                    state={state}
                    live
                  />
                  <span className="text-xs text-foreground">{state}</span>
                </div>
              ))}
            </div>
          </div>
        </div>,
        { router: false },
      );

      await vi.waitFor(() => {
        const avatars = screen.container.querySelectorAll("[data-evie-bot-avatar]");
        expect(avatars.length).toBe(12);
      });
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("renders Chinese BotMountedFolders in both regular workspace and scratch sandbox modes", async () => {
    await page.viewport(860, 420);
    const envId = EnvironmentId.make("local");
    const projectId = ProjectId.make("proj-auto");

    await using screen = await render(
      <TooltipProvider>
        <div
          style={{ width: 780, padding: 24, background: "var(--background)" }}
          className="flex flex-col gap-4"
        >
          <section className="overflow-hidden rounded-2xl border border-border/60 bg-card/45">
            <div className="px-3.5 py-2.5 text-xs font-medium text-foreground">
              汽车开关工程（主工作区）
            </div>
            <BotMountedFolders
              environmentId={envId}
              projectId={projectId}
              workspaceRoot="/Users/alex/Work/auto-switch"
              isScratch={false}
              variant="studio"
            />
          </section>

          <section className="overflow-hidden rounded-2xl border border-border/60 bg-card/45">
            <div className="px-3.5 py-2.5 text-xs font-medium text-foreground">
              通用沙盒（不绑定项目）
            </div>
            <BotMountedFolders
              environmentId={envId}
              projectId={ProjectId.make("proj-scratch")}
              workspaceRoot="/Users/alex/.evie/scratch"
              isScratch
              variant="studio"
            />
          </section>
        </div>
      </TooltipProvider>,
      { locale: "zh", router: "/bots" },
    );

    const text = screen.container.textContent ?? "";
    expect(text).toContain("附加文件夹");
    expect(text).toContain("挂载文件夹");
    expect(text).toContain("可额外挂载工作知识库等文件夹");
    expect(text).toContain("通用沙盒暂不支持附加文件夹");
  });

  it("renders Bot Cockpit Files & Soul tab with mounted folders section in Chinese", async () => {
    await page.viewport(520, 820);
    const envId = EnvironmentId.make("local");
    const coordinator = makeBot("bot:coordinator", "吏部尚书·蹇义", "cloud", "#8B6CE8");
    const worker = makeBot(
      "bot:11ec31b8-4a2e-4614-a5d3-98edfd466674",
      "文本审计专员",
      "shield",
      "#D97757",
    );

    await using screen = await render(
      <div style={{ width: 420, height: 760, border: "1px solid var(--border)" }}>
        <TooltipProvider>
          <BotCockpitContent environmentId={envId} bot={coordinator} bots={[coordinator, worker]} />
        </TooltipProvider>
      </div>,
      { locale: "zh", router: `/${envId}/${coordinator.threadId}` },
    );

    await userEvent.click(screen.getByTestId("bot-inspector-tab-materials"));
    await expect.element(screen.getByTestId("bot-mounted-folders-cockpit")).toBeVisible();
    expect(screen.getByTestId("bot-mounted-folders-cockpit").element().textContent ?? "").toContain(
      "附加文件夹",
    );
  });
});
