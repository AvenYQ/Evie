import type {
  BotAppearance,
  BotAvatarEngineId,
  BotAvatarExpressionId,
} from "@t3tools/tasks-contracts/v1";
import type { ActionId, ExpressionId, ShapeId, StateId } from "@meowsora/bloub-core";
import {
  examples,
  galleryDefs,
  grok,
  type OpenBotAvatarDef,
  type OpenBotStateInput,
} from "../../../vendor/avatarEngines.mjs";
import { EVIE_BLOUB_CUSTOM_SHAPE_SET } from "./evieBloubShapes.ts";
import { EVIE_ORIGINAL_SHAPES } from "./evieOriginalShapes.ts";
import { resolveOpenBotIdleExpressionPose, resolveOpenBotTaskPose } from "./openBotPoses.ts";

export type BotAvatarState = "idle" | "thinking" | "working" | "waiting" | "done" | "blocked";

export type BotAvatarGesture = ActionId;

export type BloubEngineId = "bloub-plush" | "bloub-sticker" | "bloub-matrix" | "bloub-flat";
export type ActiveBotAvatarEngineId =
  | "bloub-plush"
  | "bloub-sticker"
  | "bloub-matrix"
  | "openbot-fluffy"
  | "grok";

export type BotStudioMaterialTabId = "plush" | "sticker" | "matrix" | "minimal3d";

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
  { id: "obsidian", label: "墨曜黑", hex: "#232734", legacyColor: "black" },
];

export interface BotAvatarExpressionOption {
  readonly id: BotAvatarExpressionId;
  readonly label: string;
}

export const BOT_AVATAR_EXPRESSIONS: ReadonlyArray<BotAvatarExpressionOption> = [
  { id: "natural", label: "自然" },
  { id: "focus", label: "专注" },
  { id: "curious", label: "好奇" },
  { id: "smile", label: "微笑" },
  { id: "firm", label: "笃定" },
  { id: "unsure", label: "困惑" },
  { id: "surprise", label: "惊喜" },
  { id: "concern", label: "关切" },
  { id: "drowsy", label: "慵懒" },
];

export interface BotStudioMaterialTab {
  readonly id: BotStudioMaterialTabId;
  readonly label: string;
  readonly defaultEngine: ActiveBotAvatarEngineId;
  readonly description: string;
}

/**
 * Curated, zero-overlap material lineup (glass and redundant flat styles retired):
 * - Plush unifies Bloub interactive brushable fur with Evie's original multi-part fluffy silhouettes.
 * - Sticker & Matrix bring Bloub's signature holographic foil and LED dot-matrix finishes.
 * - Minimal 3D retains lightweight zero-WebGL 3D projected SVG geometry.
 */
export const BOT_STUDIO_MATERIAL_TABS: ReadonlyArray<BotStudioMaterialTab> = [
  {
    id: "plush",
    label: "绒毛",
    defaultEngine: "bloub-plush",
    description: "全系高精纤维与真实弹簧可撸绒毛",
  },
  {
    id: "sticker",
    label: "贴纸",
    defaultEngine: "bloub-sticker",
    description: "虹彩镭射渐变、模切白边与动态卷角",
  },
  {
    id: "matrix",
    label: "点阵屏",
    defaultEngine: "bloub-matrix",
    description: "暗色微倒角机身与 LED 像素点阵眼",
  },
  {
    id: "minimal3d",
    label: "极简 3D",
    defaultEngine: "grok",
    description: "轻盈 3D 投影几何与动态挖空眼",
  },
];

export interface BotAvatarEngineOption {
  readonly id: ActiveBotAvatarEngineId;
  readonly label: string;
  readonly badge: string;
  readonly description: string;
}

export const BOT_AVATAR_ENGINES: ReadonlyArray<BotAvatarEngineOption> = [
  {
    id: "bloub-plush",
    label: "可撸绒毛",
    badge: "Bloub",
    description: "高精纤维与真实弹簧撸毛手感",
  },
  {
    id: "bloub-sticker",
    label: "镭射贴纸",
    badge: "Bloub",
    description: "虹彩渐变、星芒与动态卷角",
  },
  {
    id: "bloub-matrix",
    label: "点阵屏",
    badge: "Bloub",
    description: "金属边框与自适应 LED 点阵眼",
  },
  {
    id: "openbot-fluffy",
    label: "Evie 毛绒",
    badge: "Evie 3D",
    description: "5 层体积绒毛与 Evie 原创剪影",
  },
  {
    id: "grok",
    label: "极简 3D",
    badge: "Grok Bot",
    description: "3D 投影几何与动态挖空眼",
  },
];

export interface BotAvatarShapeOption {
  readonly id: string;
  readonly label: string;
  readonly engine?: ActiveBotAvatarEngineId;
  readonly original?: boolean;
  readonly brushable?: boolean;
}

export interface BotStudioShapeGroup {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly engine: ActiveBotAvatarEngineId;
  readonly shapes: ReadonlyArray<BotAvatarShapeOption>;
}

const BLOUB_SHAPE_LABELS: Readonly<Record<ShapeId, string>> = {
  cloud: "云朵",
  octopus: "章鱼",
  ghost: "幽灵",
  droplet: "水滴",
  flower: "花朵",
  spark: "星芒",
  squircle: "圆方",
  pebble: "鹅卵石",
  capsule: "胶囊",
  circle: "圆球",
  hexagon: "六边",
  diamond: "菱钻",
  pentagon: "五边",
  triangle: "三角",
};

const CURATED_BLOUB_IDS: ReadonlyArray<ShapeId> = [
  "cloud",
  "octopus",
  "ghost",
  "droplet",
  "flower",
  "spark",
  "squircle",
  "pebble",
  "capsule",
  "circle",
  "hexagon",
  "diamond",
  "pentagon",
  "triangle",
];

const BLOUB_KNOWN_SHAPES = new Set<string>(CURATED_BLOUB_IDS);

export const BLOUB_SHAPES: ReadonlyArray<BotAvatarShapeOption> = CURATED_BLOUB_IDS.map((id) => ({
  id,
  label: BLOUB_SHAPE_LABELS[id],
  brushable: true,
}));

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

/** Shapes already covered at higher fidelity by Bloub inside the unified Plush material tab. */
const PLUSH_BLOUB_SUPERSEDED_OPENBOT_IDS = new Set<string>(["octopus", "cloud", "ghost", "star"]);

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

export function isBloubEngine(engine: BotAvatarEngineId): engine is BloubEngineId {
  return (
    engine === "bloub-plush" ||
    engine === "bloub-sticker" ||
    engine === "bloub-matrix" ||
    engine === "bloub-flat"
  );
}

export function bloubMaterialForEngine(
  engine: BloubEngineId,
): "plush" | "sticker" | "matrix" | "flat" {
  switch (engine) {
    case "bloub-plush":
      return "plush";
    case "bloub-sticker":
      return "sticker";
    case "bloub-matrix":
      return "matrix";
    case "bloub-flat":
      return "flat";
  }
}

export function materialTabForEngine(engine: BotAvatarEngineId): BotStudioMaterialTabId {
  switch (engine) {
    case "bloub-sticker":
      return "sticker";
    case "bloub-matrix":
      return "matrix";
    case "grok":
      return "minimal3d";
    case "bloub-plush":
    case "bloub-flat":
    case "openbot-fluffy":
    case "openbot-glass":
    case "openbot-flat":
      return "plush";
  }
}

export function shapeGroupsForMaterialTab(
  tab: BotStudioMaterialTabId,
): ReadonlyArray<BotStudioShapeGroup> {
  switch (tab) {
    case "plush":
      return [
        {
          id: "bloub-plush",
          label: "可撸绒毛",
          hint: "全系支持拖拽撸毛",
          engine: "bloub-plush",
          shapes: BLOUB_SHAPES.map((shape) => ({
            ...shape,
            engine: "bloub-plush",
            brushable: true,
          })),
        },
        {
          id: "evie-originals",
          label: "Evie 原创",
          engine: "bloub-plush",
          shapes: EVIE_ORIGINAL_SHAPES.filter(
            (entry) => !PLUSH_BLOUB_SUPERSEDED_OPENBOT_IDS.has(entry.id),
          ).map((entry) => ({
            id: entry.id,
            label: entry.label,
            engine: "bloub-plush",
            original: true,
            brushable: true,
          })),
        },
        {
          id: "openbot-classic",
          label: "经典具象",
          engine: "bloub-plush",
          shapes: CURATED_OPENBOT_IDS.filter(
            (id) => !PLUSH_BLOUB_SUPERSEDED_OPENBOT_IDS.has(id) && OPENBOT_DEFS_BY_ID.has(id),
          ).map((id) => ({
            id,
            label: OPENBOT_SHAPE_LABELS[id] ?? id,
            engine: "bloub-plush",
            brushable: true,
          })),
        },
      ];
    case "sticker":
      return [
        {
          id: "bloub-sticker",
          label: "贴纸造型",
          engine: "bloub-sticker",
          shapes: BLOUB_SHAPES.map((shape) => ({ ...shape, engine: "bloub-sticker" })),
        },
      ];
    case "matrix":
      return [
        {
          id: "bloub-matrix",
          label: "点阵机身",
          engine: "bloub-matrix",
          shapes: BLOUB_SHAPES.map((shape) => ({ ...shape, engine: "bloub-matrix" })),
        },
      ];
    case "minimal3d":
      return [
        {
          id: "grok-shapes",
          label: "几何造型",
          engine: "grok",
          shapes: GROK_SHAPES.map((shape) => ({ ...shape, engine: "grok" })),
        },
      ];
  }
}

export function isBloubPlushIcon(iconId: string): boolean {
  return (
    BLOUB_KNOWN_SHAPES.has(iconId) ||
    EVIE_BLOUB_CUSTOM_SHAPE_SET.has(iconId) ||
    iconId in GROK_TO_BLOUB_ICON
  );
}

const BLOUB_PLUSH_ALL_SHAPES: ReadonlyArray<BotAvatarShapeOption> = [
  ...BLOUB_SHAPES,
  ...EVIE_ORIGINAL_SHAPES.filter((entry) => !PLUSH_BLOUB_SUPERSEDED_OPENBOT_IDS.has(entry.id)).map(
    (entry) => ({
      id: entry.id,
      label: entry.label,
      original: true,
      brushable: true,
    }),
  ),
  ...CURATED_OPENBOT_IDS.filter(
    (id) => !PLUSH_BLOUB_SUPERSEDED_OPENBOT_IDS.has(id) && OPENBOT_DEFS_BY_ID.has(id),
  ).map((id) => ({
    id,
    label: OPENBOT_SHAPE_LABELS[id] ?? id,
    brushable: true,
  })),
];

export function shapesForEngine(engine: BotAvatarEngineId): ReadonlyArray<BotAvatarShapeOption> {
  if (engine === "bloub-plush" || engine === "bloub-flat") return BLOUB_PLUSH_ALL_SHAPES;
  if (isBloubEngine(engine)) return BLOUB_SHAPES;
  return engine === "grok" ? GROK_SHAPES : OPENBOT_SHAPES;
}

const BLOUB_TO_GROK_ICON: Readonly<Record<string, string>> = {
  droplet: "teardrop",
  hexagon: "hex",
  spark: "sparkle",
  circle: "blob",
  pebble: "blob",
  octopus: "cloud",
  ghost: "cloud",
};

const GROK_TO_BLOUB_ICON: Readonly<Record<string, ShapeId>> = {
  teardrop: "droplet",
  hex: "hexagon",
  sparkle: "spark",
  star: "spark",
  blob: "circle",
};

/** Maps the current (engine, icon) smoothly when switching between Studio material tabs. */
export function resolveMaterialTabSwitch(
  targetTab: BotStudioMaterialTabId,
  currentIcon: string,
): { readonly engine: ActiveBotAvatarEngineId; readonly icon: string } {
  if (targetTab === "minimal3d") {
    if (GROK_KNOWN_SHAPES.has(currentIcon)) return { engine: "grok", icon: currentIcon };
    const mapped = BLOUB_TO_GROK_ICON[currentIcon];
    if (mapped && GROK_KNOWN_SHAPES.has(mapped)) return { engine: "grok", icon: mapped };
    return { engine: "grok", icon: "cloud" };
  }

  if (targetTab === "sticker" || targetTab === "matrix") {
    const engine: ActiveBotAvatarEngineId =
      targetTab === "sticker" ? "bloub-sticker" : "bloub-matrix";
    if (BLOUB_KNOWN_SHAPES.has(currentIcon)) return { engine, icon: currentIcon };
    const mapped = GROK_TO_BLOUB_ICON[currentIcon];
    if (mapped) return { engine, icon: mapped };
    return { engine, icon: targetTab === "matrix" ? "squircle" : "cloud" };
  }

  // Switching to "plush": every Bloub, Evie Original, and Curated Classic shape runs on Bloub brushable plush.
  if (BLOUB_KNOWN_SHAPES.has(currentIcon) || EVIE_BLOUB_CUSTOM_SHAPE_SET.has(currentIcon)) {
    return { engine: "bloub-plush", icon: currentIcon };
  }
  const mappedBloub = GROK_TO_BLOUB_ICON[currentIcon];
  if (mappedBloub) {
    return { engine: "bloub-plush", icon: mappedBloub };
  }
  if (OPENBOT_DEFS_BY_ID.has(currentIcon)) {
    return { engine: "openbot-fluffy", icon: currentIcon };
  }
  return { engine: "bloub-plush", icon: "cloud" };
}

export function bloubShapeFor(iconId: string): ShapeId {
  if (BLOUB_KNOWN_SHAPES.has(iconId)) return iconId as ShapeId;
  return GROK_TO_BLOUB_ICON[iconId] ?? "cloud";
}

export function openBotDefFor(iconId: string): OpenBotAvatarDef {
  return OPENBOT_DEFS_BY_ID.get(iconId) ?? OPENBOT_ALL_DEFS[0]!;
}

export function grokShapeFor(iconId: string): string {
  if (GROK_KNOWN_SHAPES.has(iconId)) return iconId;
  return BLOUB_TO_GROK_ICON[iconId] ?? "cloud";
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
  readonly engine: ActiveBotAvatarEngineId;
  readonly icon: string;
  readonly color: string;
  readonly expression: BotAvatarExpressionId;
}

const DEFAULT_ENGINES_CYCLE: ReadonlyArray<ActiveBotAvatarEngineId> = [
  "bloub-plush",
  "bloub-sticker",
  "bloub-matrix",
  "grok",
];

function normalizeRetiredEngine(
  engine: BotAvatarEngineId | undefined,
  rawIcon: string | undefined,
): ActiveBotAvatarEngineId | undefined {
  if (engine === undefined) return undefined;
  if (engine === "bloub-flat") return "bloub-plush";
  // Upgrade legacy OpenBot plush/glass/flat bots automatically onto Bloub brushable plush
  // whenever their silhouette is covered by Bloub or our sculpted Evie/Classic Bloub catalog.
  if (engine === "openbot-fluffy" || engine === "openbot-glass" || engine === "openbot-flat") {
    if (!rawIcon || isBloubPlushIcon(rawIcon)) {
      return "bloub-plush";
    }
    return "openbot-fluffy";
  }
  return engine;
}

/** Derives a stable multi-engine avatar config even for legacy bots saved before newer fields existed. */
export function resolveBotAvatarConfig(
  botId: string,
  appearance: BotAppearance | null | undefined,
): ResolvedBotAvatarConfig {
  const hash = hashString(botId || "bot");
  const rawIcon = appearance?.avatarIcon;
  const engine =
    normalizeRetiredEngine(appearance?.avatarEngine, rawIcon) ??
    DEFAULT_ENGINES_CYCLE[hash % DEFAULT_ENGINES_CYCLE.length]!;
  const shapes = shapesForEngine(engine);
  const defaultIcon =
    shapes[(hash >>> 3) % shapes.length]?.id ??
    (engine === "openbot-fluffy" ? "cat" : engine === "bloub-matrix" ? "squircle" : "cloud");
  const mappedBloubIcon =
    rawIcon &&
    engine === "bloub-plush" &&
    !BLOUB_KNOWN_SHAPES.has(rawIcon) &&
    !EVIE_BLOUB_CUSTOM_SHAPE_SET.has(rawIcon)
      ? GROK_TO_BLOUB_ICON[rawIcon]
      : undefined;
  const icon =
    mappedBloubIcon ??
    (rawIcon && shapes.some((entry) => entry.id === rawIcon)
      ? rawIcon
      : rawIcon && engine === "bloub-plush" && isBloubPlushIcon(rawIcon)
        ? rawIcon
        : rawIcon && isBloubEngine(engine) && BLOUB_KNOWN_SHAPES.has(rawIcon)
          ? rawIcon
          : rawIcon && engine === "openbot-fluffy" && OPENBOT_DEFS_BY_ID.has(rawIcon)
            ? rawIcon
            : rawIcon && engine === "grok" && GROK_KNOWN_SHAPES.has(rawIcon)
              ? rawIcon
              : defaultIcon);
  const color =
    appearance?.avatarColor ??
    (appearance?.color
      ? legacyColorToHex(appearance.color)
      : BOT_AVATAR_SWATCHES[(hash >>> 6) % (BOT_AVATAR_SWATCHES.length - 1)]!.hex);
  const expression: BotAvatarExpressionId = appearance?.avatarExpression ?? "natural";
  return { engine, icon, color, expression };
}

export function openBotStateForState(
  state: BotAvatarState,
  options?: { readonly size?: number; readonly expression?: BotAvatarExpressionId },
): OpenBotStateInput {
  if (state === "idle") {
    return resolveOpenBotIdleExpressionPose(options?.expression ?? "natural", options?.size);
  }
  return resolveOpenBotTaskPose(state, options?.size);
}

export function grokStateForState(
  state: BotAvatarState,
  expression: BotAvatarExpressionId = "natural",
): string {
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
      switch (expression) {
        case "focus":
          return "reading";
        case "curious":
          return "curious";
        case "unsure":
          return "confused";
        case "smile":
          return "happy";
        case "surprise":
          return "surprised";
        case "concern":
          return "shy";
        case "firm":
          return "suspicious";
        case "drowsy":
          return "drowsy";
        case "natural":
        default:
          return "idle";
      }
  }
}

export function bloubStateForState(
  state: BotAvatarState,
  restingExpression: BotAvatarExpressionId = "natural",
): {
  readonly state: StateId;
  readonly expression: ExpressionId;
  readonly entryGesture?: ActionId;
} {
  switch (state) {
    case "thinking":
      return { state: "think", expression: restingExpression };
    case "working":
      return { state: "work", expression: "focus" };
    case "waiting":
      return {
        state: "listen",
        expression: restingExpression === "natural" ? "curious" : restingExpression,
      };
    case "done":
      return { state: "idle", expression: "smile", entryGesture: "hop" };
    case "blocked":
      return { state: "idle", expression: "concern", entryGesture: "shake" };
    case "idle":
      return { state: "idle", expression: restingExpression };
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
