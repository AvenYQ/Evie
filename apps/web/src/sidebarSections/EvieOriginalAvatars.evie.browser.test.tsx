import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId, type Bot } from "@t3tools/tasks-contracts/v1";
import {
  BOT_STAGE_DEFAULT_SIZE,
  BotAvatar,
  BotChatStageView,
  BotStageSizeControl,
  resetBotStageSizeForTests,
} from "@t3tools/tasks-web/bots";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { TooltipProvider } from "../components/ui/tooltip";
import { render } from "../../test/render";

const EVIE_ORIGINALS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly color: string;
}> = [
  { id: "puppy", label: "垂耳小狗", color: "#E09F3E" },
  { id: "shiba", label: "柴犬", color: "#D97757" },
  { id: "duck", label: "Evie 小鸭", color: "#E09F3E" },
  { id: "panda", label: "小熊猫", color: "#4E5563" },
  { id: "fox", label: "小狐狸", color: "#DF626C" },
  { id: "owl", label: "猫头鹰", color: "#8B6CE8" },
  { id: "whale", label: "小鲸鱼", color: "#4A86E8" },
  { id: "octopus", label: "小章鱼", color: "#D6709B" },
  { id: "penguin", label: "小企鹅", color: "#5C6BC0" },
  { id: "dino", label: "小恐龙", color: "#4E9A74" },
  { id: "jade-seal", label: "翡翠玉玺", color: "#2FA4A9" },
  { id: "official-hat", label: "明朝官帽", color: "#5C6BC0" },
];

const BLOUB_SHOWCASE = [
  {
    id: "plush-octopus",
    engine: "bloub-plush" as const,
    icon: "octopus",
    color: "#D97757",
    expression: "smile" as const,
    label: "可撸绒毛 · 章鱼",
  },
  {
    id: "sticker-ghost",
    engine: "bloub-sticker" as const,
    icon: "ghost",
    color: "#8B6CE8",
    expression: "curious" as const,
    label: "镭射贴纸 · 幽灵",
  },
  {
    id: "matrix-squircle",
    engine: "bloub-matrix" as const,
    icon: "squircle",
    color: "#4A86E8",
    expression: "focus" as const,
    label: "点阵屏 · 圆方",
  },
  {
    id: "grok-crystal",
    engine: "grok" as const,
    icon: "crystal",
    color: "#2FA4A9",
    expression: "firm" as const,
    label: "极简 3D · 晶石",
  },
] as const;

function makeStageBot(): Bot {
  return {
    agent: {
      id: TaskAgentId.make("bot:stage-matrix-reviewer"),
      projectId: null,
      name: "代码架构评审",
      enabled: true,
      startStatuses: ["To Do"],
      startTags: [],
      startRunStatuses: [],
      archivedAt: null,
      config: {
        instructions: "Review code rigorously.",
        role: "资深代码与架构评审专家",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
        },
      },
      createdAt: "2026-12-28T00:00:00.000Z" as Bot["agent"]["createdAt"],
      updatedAt: "2026-12-28T00:00:00.000Z" as Bot["agent"]["updatedAt"],
    },
    appearance: {
      shape: "squircle",
      color: "blue",
      accessory: "none",
      avatarEngine: "bloub-plush",
      avatarIcon: "cloud",
      avatarColor: "#4A86E8",
      avatarExpression: "curious",
    },
    threadId: ThreadId.make("thread:stage-matrix-reviewer"),
    projectId: ProjectId.make("project:stage-home"),
    allowedProjectIds: [ProjectId.make("project:stage-home")],
  };
}

describe("Evie 4-Material Bot Avatars & Integrated Bot Chat Stage", () => {
  it("renders all 12 Evie Original fluffy avatars and all 4 curated studio materials without glass", async () => {
    await page.viewport(1080, 760);
    document.documentElement.classList.add("dark");

    try {
      await using screen = await render(
        <div
          style={{ width: 1040 }}
          className="flex flex-col gap-6 bg-background p-6 text-foreground"
        >
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">
              Evie 原创 12 款形象 · 绒毛 (Evie 3D Fur)
            </h2>
            <div className="grid grid-cols-6 gap-3">
              {EVIE_ORIGINALS.map((item) => (
                <div
                  key={`fluffy-${item.id}`}
                  data-testid={`evie-original-fluffy-${item.id}`}
                  className="flex flex-col items-center gap-2 rounded-2xl border border-border/60 bg-card/60 p-3"
                >
                  <BotAvatar
                    botId={`bot-fluffy-${item.id}`}
                    appearance={{
                      shape: "capsule",
                      color: "coral",
                      accessory: "none",
                      avatarEngine: "openbot-fluffy",
                      avatarIcon: item.id,
                      avatarColor: item.color,
                      avatarExpression: "smile",
                    }}
                    size={72}
                    state="idle"
                    interactive
                    brushable
                  />
                  <span className="text-xs font-medium text-foreground/90">{item.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">
              4 大精选材质 · Bloub + 极简 3D（无玻璃材质）
            </h2>
            <div className="grid grid-cols-4 gap-3">
              {BLOUB_SHOWCASE.map((item) => (
                <div
                  key={item.id}
                  data-testid={`curated-material-${item.id}`}
                  className="flex flex-col items-center gap-2 rounded-2xl border border-border/60 bg-card/60 p-4"
                >
                  <BotAvatar
                    botId={`bot-${item.id}`}
                    appearance={{
                      shape: "capsule",
                      color: "blue",
                      accessory: "none",
                      avatarEngine: item.engine,
                      avatarIcon: item.icon,
                      avatarColor: item.color,
                      avatarExpression: item.expression,
                    }}
                    size={84}
                    state="idle"
                    live
                    interactive
                    brushable
                  />
                  <span className="text-xs font-medium text-foreground/90">{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>,
      );

      for (const item of EVIE_ORIGINALS) {
        const card = screen.getByTestId(`evie-original-fluffy-${item.id}`);
        await expect.element(card).toBeVisible();
        const avatarEl = card.element().querySelector<HTMLElement>("[data-evie-bot-avatar]");
        expect(avatarEl?.dataset.avatarEngine).toBe("bloub-plush");
        expect(avatarEl?.dataset.avatarIcon).toBe(item.id);
        expect(avatarEl?.dataset.avatarBrushable).toBe("true");
      }
      for (const item of BLOUB_SHOWCASE) {
        const card = screen.getByTestId(`curated-material-${item.id}`);
        await expect.element(card).toBeVisible();
        const avatarEl = card.element().querySelector<HTMLElement>("[data-evie-bot-avatar]");
        expect(avatarEl?.dataset.avatarEngine).toBe(item.engine);
        expect(avatarEl?.dataset.avatarExpression).toBe(item.expression);
        if (item.engine === "bloub-plush") {
          expect(avatarEl?.dataset.avatarBrushable).toBe("true");
        }
      }
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("renders floating Muse-style avatar + frosted name capsule with disclosure chevron and right-sidebar S/M/L control", async () => {
    resetBotStageSizeForTests();
    const bot = makeStageBot();
    const onToggleInspector = vi.fn();

    function Harness() {
      const [size, setSize] = useState<number>(BOT_STAGE_DEFAULT_SIZE);
      const [open, setOpen] = useState(false);
      return (
        <TooltipProvider>
          <div className="relative h-64 w-full bg-background">
            <BotChatStageView
              bot={bot}
              avatarState="working"
              statusLabel="正在工作"
              inspectorOpen={open}
              workbenchLabel="Bot 设定与工作台"
              avatarSize={size}
              onToggleInspector={() => {
                onToggleInspector();
                setOpen((prev) => !prev);
              }}
            />
          </div>
          <aside data-testid="mock-right-sidebar">
            <BotStageSizeControl size={size} onChange={setSize} />
          </aside>
        </TooltipProvider>
      );
    }

    await using screen = await render(<Harness />, {
      locale: "zh",
      router: `/${EnvironmentId.make("local")}/${bot.threadId}`,
    });

    const stage = screen.getByTestId("bot-chat-stage");
    await expect.element(stage).toBeVisible();
    expect(stage.element().getAttribute("data-bot-stage-floating")).toBe("true");
    expect(stage.element().getAttribute("data-bot-stage-size")).toBe("58");
    expect(stage.element().getAttribute("data-bot-stage-size-preset")).toBe("m");

    // Top floating area stays strictly pure: only avatar + frosted name capsule with interactive chevron.
    expect(stage.element().querySelector('[data-testid="bot-stage-role"]')).toBeNull();
    expect(stage.element().querySelector('[data-testid="bot-stage-cockpit-button"]')).toBeNull();
    expect(stage.element().querySelector('[data-testid="bot-stage-resize-handle"]')).toBeNull();
    expect(stage.element().querySelector('[data-testid="bot-stage-size-s"]')).toBeNull();

    const capsule = screen.getByTestId("bot-stage-workbench-toggle");
    await expect.element(capsule).toBeVisible();
    expect(capsule.element().getAttribute("data-frosted-capsule")).toBe("true");
    expect(capsule.element().textContent).toContain("代码架构评审");
    expect(capsule.element().textContent).not.toContain("资深代码与架构评审专家");
    await expect.element(screen.getByTestId("bot-stage-capsule-chevron")).toBeVisible();
    await expect.element(screen.getByTestId("bot-stage-status-dot")).toBeInTheDocument();

    await userEvent.click(capsule);
    expect(onToggleInspector).toHaveBeenCalledOnce();
    expect(capsule.element().getAttribute("data-active")).toBe("true");

    // Right-sidebar S/M/L control updates the floating stage size smoothly.
    await userEvent.click(screen.getByTestId("bot-stage-size-s"));
    expect(stage.element().getAttribute("data-bot-stage-size")).toBe("44");
    expect(stage.element().getAttribute("data-bot-stage-size-preset")).toBe("s");

    await userEvent.click(screen.getByTestId("bot-stage-size-l"));
    expect(stage.element().getAttribute("data-bot-stage-size")).toBe("80");
    expect(stage.element().getAttribute("data-bot-stage-size-preset")).toBe("l");
  });
});
