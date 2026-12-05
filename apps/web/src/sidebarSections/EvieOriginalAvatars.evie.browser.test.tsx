import "../index.css";
import "../weft/weft.css";

import { BotAvatar } from "@t3tools/tasks-web/bots";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";

const SHOWCASE: ReadonlyArray<{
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

describe("Evie Original 3D Bot Avatars", () => {
  it("renders all 12 Evie Original characters in both fluffy fur and refractive glass", async () => {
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
              Evie 原创 12 款形象 · 毛茸茸 (3D Volumetric Fur)
            </h2>
            <div className="grid grid-cols-6 gap-3">
              {SHOWCASE.map((item) => (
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
                    }}
                    size={72}
                    state="idle"
                  />
                  <span className="text-xs font-medium text-foreground/90">{item.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">
              Evie 原创 12 款形象 · 透亮玻璃 (3D Refractive Glass)
            </h2>
            <div className="grid grid-cols-6 gap-3">
              {SHOWCASE.map((item) => (
                <div
                  key={`glass-${item.id}`}
                  data-testid={`evie-original-glass-${item.id}`}
                  className="flex flex-col items-center gap-2 rounded-2xl border border-border/60 bg-card/60 p-3"
                >
                  <BotAvatar
                    botId={`bot-glass-${item.id}`}
                    appearance={{
                      shape: "capsule",
                      color: "coral",
                      accessory: "none",
                      avatarEngine: "openbot-glass",
                      avatarIcon: item.id,
                      avatarColor: item.color,
                    }}
                    size={72}
                    state="idle"
                  />
                  <span className="text-xs font-medium text-foreground/90">{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>,
      );

      for (const item of SHOWCASE) {
        await expect.element(screen.getByTestId(`evie-original-fluffy-${item.id}`)).toBeVisible();
        await expect.element(screen.getByTestId(`evie-original-glass-${item.id}`)).toBeVisible();
      }
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });
});
