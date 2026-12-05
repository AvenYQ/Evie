export interface OpenBotAvatarDef {
  readonly version: number;
  readonly id: string;
  readonly name: string;
  readonly body: { readonly path: string };
  readonly eyes: {
    readonly x: number;
    readonly y: number;
    readonly spacing: number;
    readonly scale?: number;
  };
  readonly color?: string;
}

export type OpenBotMaterial = "flat" | { readonly id?: string; readonly name?: string };

export interface OpenBotAvatarFrame {
  readonly color: string;
  readonly ink: string;
}

export interface OpenBotCanvasSurface {
  readonly canvas: HTMLCanvasElement;
  readonly wrap: HTMLDivElement;
}

export interface OpenBotMountOptions {
  readonly definition: OpenBotAvatarDef;
  readonly color?: string;
  readonly eyeColor?: string;
  readonly material?: OpenBotMaterial;
  readonly depth?: number;
  readonly state?: string;
  readonly mood?: string;
  readonly followPointer?: boolean;
  readonly reducedMotion?: boolean | "system";
  readonly still?: boolean;
  readonly renderer?: "canvas" | "scene";
  readonly label?: string;
}

export interface OpenBotMountedAvatar {
  update(options: Partial<OpenBotMountOptions>): void;
  destroy(): void;
}

export function mountAvatar(
  element: HTMLElement,
  options: OpenBotMountOptions,
): OpenBotMountedAvatar;

export function trackPointer(target?: Window | Document | HTMLElement): () => void;

export function mountCanvas(
  element: HTMLElement,
  key: string,
  definition: OpenBotAvatarDef,
  depth: number | undefined,
): OpenBotCanvasSurface;

export function paintCanvas(
  surface: OpenBotCanvasSurface,
  frame: OpenBotAvatarFrame,
  size: number,
  fill?: string,
  ink?: string,
  material?: OpenBotMaterial,
): void;

export function liveFrame(
  definition: OpenBotAvatarDef,
  options?: {
    readonly color?: string;
    readonly state?: string;
    readonly mood?: string;
    readonly size?: number;
    readonly reducedMotion?: boolean;
  },
): OpenBotAvatarFrame;

export const fluffy: OpenBotMaterial;
export const glass: OpenBotMaterial;

export const examples: ReadonlyArray<OpenBotAvatarDef>;
export const galleryDefs: ReadonlyArray<OpenBotAvatarDef>;

export interface GrokAvatarController {
  update(props: Record<string, unknown>): void;
  setState(state: string): void;
  setBody(body: string): void;
  setPlaying(playing: boolean): void;
  setExpression(name: string, duration?: number): void;
  blink(): void;
  look(angle: number): void;
  restart(): void;
  poke(name: string, strength?: number): void;
  gaze(point: { readonly x: number; readonly y: number } | null): void;
  destroy(): void;
}

export interface GrokAvatarColorEntry {
  readonly id: string;
  readonly label: string;
  readonly value: string;
}

export const grok: {
  readonly SHAPES: ReadonlyArray<string>;
  readonly BODIES: ReadonlyArray<string>;
  readonly COLORS: ReadonlyArray<GrokAvatarColorEntry>;
  readonly STATES: ReadonlyArray<string>;
  readonly COMPACT_SIZE: number;
  colorValue(id: string): string | null;
  pinnedColor(shape: string): string | null;
  bodyFor(shape: string): string;
  resolveAvatar(input: string | Record<string, unknown>): {
    readonly shape: string;
    readonly color: string;
  };
  renderAvatarSvg(options?: Record<string, unknown>): string;
  createAvatar(element: Element, options?: Record<string, unknown>): GrokAvatarController;
};
