import type { BotAppearance, BotAvatarEngineId } from "@t3tools/tasks-contracts/v1";
import {
  examples,
  galleryDefs,
  grok,
  type OpenBotAvatarDef,
  type OpenBotStateInput,
} from "../../../vendor/avatarEngines.mjs";
import { resolveOpenBotHoverPose, resolveOpenBotTaskPose } from "./openBotPoses.ts";
import { EVIE_ORIGINAL_SHAPES } from "./evieOriginalShapes.ts";

export type BotAvatarState = "idle" | "thinking" | "working" | "waiting" | "done" | "blocked";

export interface BotAvatarPaletteSwatch {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
  readonly legacyColor: BotAppearance["color"];
}

export const BOT_AVATAR_SWATCHES: ReadonlyArray<BotAvatarPaletteSwatch> = [
  { id: "terracotta", label: "陶土橘", hex: "#D97757", legacyColor: "coral" },
  { id: "cobalt", label: "钴蓝", hex: "#4A86E8", legacyColor: "blue" },
  { id: "sage", label: "鼠尾草绿", hex: "#4E9A74", legacyColor: "green" },
  { id: "plum", label: "鸢尾紫", hex: "#8B6CE8", legacyColor: "purple" },
  { id: "amber", label: "琥珀黄", hex: "#E09F3E", legacyColor: "yellow" },
  { id: "teal", label: "青碧", hex: "#2FA4A9", legacyColor: "teal" },
  { id: "crimson", label: "绯红", hex: "#DF626C", legacyColor: "red" },
  { id: "rose", label: "雾粉", hex: "#D6709B", legacyColor: "orange" },
  { id: "indigo", label: "深靛", hex: "#5C6BC0", legacyColor: "navy" },
  { id: "slate", label: "曜石灰", hex: "#4E5563", legacyColor: "gray" },
];

export interface BotAvatarEngineOption {
  readonly id: BotAvatarEngineId;
  readonly label: string;
  readonly badge: string;
  readonly description: string;
}

export const BOT_AVATAR_ENGINES: ReadonlyArray<BotAvatarEngineOption> = [
  {
    id: "openbot-fluffy",
    label: "毛茸茸",
    badge: "Evie 3D",
    description: "5 层体积绒毛与立体黑豆眼",
  },
  {
    id: "grok",
    label: "极简 3D",
    badge: "Grok Bot",
    description: "3D 投影几何与动态挖空眼",
  },
  {
    id: "openbot-glass",
    label: "透亮玻璃",
    badge: "Evie 3D",
    description: "3D 折射玻璃与高光质感",
  },
  {
    id: "openbot-flat",
    label: "轻立体",
    badge: "Evie 3D",
    description: "清爽分层轮廓与轻盈动效",
  },
];

export interface BotAvatarShapeOption {
  readonly id: string;
  readonly label: string;
  readonly original?: boolean;
}

const OPENBOT_SHAPE_LABELS: Readonly<Record<string, string>> = {
  cat: "小猫",
  bunny: "兔子",
  cloud: "云朵",
  star: "星芒",
  rocket: "火箭",
  shield: "盾牌",
  brain: "大脑",
  ghost: "幽灵",
  sprout: "新芽",
  mug: "咖啡杯",
  lightbulb: "灵感灯",
  "watering-can": "水壶",
  magnifier: "放大镜",
  book: "书本",
  egg: "萌蛋",
  bull: "金牛",
  camera: "相机",
  palette: "调色盘",
  "paint-brush": "画笔",
  "witch-hat": "魔法帽",
  controller: "手柄",
  chat: "气泡",
};

const OPENBOT_ALL_DEFS: ReadonlyArray<OpenBotAvatarDef> = [
  ...EVIE_ORIGINAL_SHAPES.map((entry) => entry.def),
  ...galleryDefs,
  ...examples.filter((item) => !galleryDefs.some((entry) => entry.id === item.id)),
];

const OPENBOT_DEFS_BY_ID = new Map<string, OpenBotAvatarDef>(
  OPENBOT_ALL_DEFS.map((def) => [def.id, def]),
);

const CURATED_OPENBOT_IDS = [
  "cat",
  "bunny",
  "cloud",
  "star",
  "sprout",
  "shield",
  "brain",
  "rocket",
  "ghost",
  "lightbulb",
  "mug",
  "magnifier",
  "book",
  "egg",
  "bull",
  "camera",
  "palette",
  "witch-hat",
] as const;

export const OPENBOT_SHAPES: ReadonlyArray<BotAvatarShapeOption> = [
  ...EVIE_ORIGINAL_SHAPES.map((entry) => ({
    id: entry.id,
    label: entry.label,
    original: true,
  })),
  ...CURATED_OPENBOT_IDS.filter((id) => OPENBOT_DEFS_BY_ID.has(id)).map((id) => ({
    id,
    label: OPENBOT_SHAPE_LABELS[id] ?? id,
  })),
];

const GROK_SHAPE_LABELS: Readonly<Record<string, string>> = {
  cloud: "云团",
  teardrop: "水滴",
  squircle: "圆方",
  hex: "六边",
  blob: "圆球",
  sparkle: "星闪",
  clover: "四叶草",
  heart: "爱心",
  crystal: "晶石",
  flower: "花朵",
  capsule: "胶囊",
  star: "六星",
  crown: "皇冠",
  diamond: "菱钻",
  dome: "穹顶",
  pumpkin: "南瓜",
  peanut: "花生",
  acorn: "橡果",
};

const CURATED_GROK_IDS = [
  "cloud",
  "teardrop",
  "squircle",
  "blob",
  "sparkle",
  "clover",
  "heart",
  "hex",
  "crystal",
  "flower",
  "capsule",
  "star",
  "diamond",
  "dome",
  "crown",
  "pumpkin",
] as const;

const GROK_KNOWN_SHAPES = new Set<string>([...grok.SHAPES, "pumpkin"]);

export const GROK_SHAPES: ReadonlyArray<BotAvatarShapeOption> = CURATED_GROK_IDS.filter((id) =>
  GROK_KNOWN_SHAPES.has(id),
).map((id) => ({
  id,
  label: GROK_SHAPE_LABELS[id] ?? id,
}));

export function shapesForEngine(engine: BotAvatarEngineId): ReadonlyArray<BotAvatarShapeOption> {
  return engine === "grok" ? GROK_SHAPES : OPENBOT_SHAPES;
}

export function openBotDefFor(iconId: string): OpenBotAvatarDef {
  return OPENBOT_DEFS_BY_ID.get(iconId) ?? OPENBOT_ALL_DEFS[0]!;
}

export function grokShapeFor(iconId: string): string {
  return GROK_KNOWN_SHAPES.has(iconId) ? iconId : "cloud";
}

export function legacyColorToHex(color: BotAppearance["color"] | undefined): string {
  const matched = BOT_AVATAR_SWATCHES.find((swatch) => swatch.legacyColor === color);
  return matched?.hex ?? BOT_AVATAR_SWATCHES[0]!.hex;
}

export function hexToLegacyColor(hex: string): BotAppearance["color"] {
  const lower = hex.toLowerCase();
  const matched = BOT_AVATAR_SWATCHES.find((swatch) => swatch.hex.toLowerCase() === lower);
  return matched?.legacyColor ?? "coral";
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index++) {
    hash = Math.imul(hash ^ input.charCodeAt(index), 16777619) >>> 0;
  }
  return hash;
}

export interface ResolvedBotAvatarConfig {
  readonly engine: BotAvatarEngineId;
  readonly icon: string;
  readonly color: string;
}

const DEFAULT_ENGINES_CYCLE: ReadonlyArray<BotAvatarEngineId> = [
  "openbot-fluffy",
  "grok",
  "openbot-glass",
  "grok",
];

/** Derives a stable dual-engine avatar config even for legacy bots saved before avatarEngine existed. */
export function resolveBotAvatarConfig(
  botId: string,
  appearance: BotAppearance | null | undefined,
): ResolvedBotAvatarConfig {
  const hash = hashString(botId || "bot");
  const engine =
    appearance?.avatarEngine ?? DEFAULT_ENGINES_CYCLE[hash % DEFAULT_ENGINES_CYCLE.length]!;
  const shapes = shapesForEngine(engine);
  const defaultIcon =
    shapes[(hash >>> 3) % shapes.length]?.id ?? (engine === "grok" ? "cloud" : "cat");
  const rawIcon = appearance?.avatarIcon;
  const icon =
    rawIcon && shapes.some((entry) => entry.id === rawIcon)
      ? rawIcon
      : rawIcon && engine !== "grok" && OPENBOT_DEFS_BY_ID.has(rawIcon)
        ? rawIcon
        : rawIcon && engine === "grok" && GROK_KNOWN_SHAPES.has(rawIcon)
          ? rawIcon
          : defaultIcon;
  const color =
    appearance?.avatarColor ??
    (appearance?.color
      ? legacyColorToHex(appearance.color)
      : BOT_AVATAR_SWATCHES[(hash >>> 6) % BOT_AVATAR_SWATCHES.length]!.hex);
  return { engine, icon, color };
}

export function openBotStateForState(
  state: BotAvatarState,
  options?: { readonly size?: number; readonly hovered?: boolean },
): OpenBotStateInput {
  if (state === "idle") {
    return options?.hovered ? resolveOpenBotHoverPose(options.size) : "idle";
  }
  return resolveOpenBotTaskPose(state, options?.size);
}

export function grokStateForState(state: BotAvatarState): string {
  switch (state) {
    case "thinking":
      return "curious";
    case "working":
      return "working";
    case "waiting":
      return "listening";
    case "done":
      return "happy";
    case "blocked":
      return "confused";
    case "idle":
      return "idle";
  }
}

export function botStatusToAvatarState(statusKind: string | null | undefined): BotAvatarState {
  switch (statusKind) {
    case "preparing":
      return "thinking";
    case "working":
      return "working";
    case "waiting":
    case "approval":
    case "input":
    case "request":
      return "waiting";
    case "done":
      return "done";
    case "failed":
    case "limited":
      return "blocked";
    default:
      return "idle";
  }
}
