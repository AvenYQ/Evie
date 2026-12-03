import "./platen-composer.css";
import { observeResize } from "../lib/observeResize";

const SURFACE_SELECTOR = '[data-chat-composer-main-surface="true"]';
const EDITOR_SELECTOR =
  '.composer-tiptap[contenteditable="true"], [data-testid="composer-editor"][contenteditable="true"]';

const LAMP_STORAGE_KEY = "weft:platen-lamp";
const SOUND_STORAGE_KEY = "weft:platen-sound";
const CAPSULE_EDGE_MARGIN = 40;
const TOP_RAIL_Y = 13;

function readStorage(key: string, fallback: boolean): boolean {
  try {
    const value = window.localStorage.getItem(key);
    if (value === "on") return true;
    if (value === "off") return false;
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return fallback;
}

function writeStorage(key: string, enabled: boolean): void {
  try {
    window.localStorage.setItem(key, enabled ? "on" : "off");
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

class PlatenAudio {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      try {
        this.ctx = new AudioCtor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playStrike(freq = 195, volume = 0.036): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.018));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.25));
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = freq * 4 + (Math.random() * 180 - 90);
    filter.Q.value = 1.85;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(now);
  }

  playReturn(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.09);
    gain.gain.setValueAtTime(0.028, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playBell(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1760, now);
    gain.gain.setValueAtTime(0.014, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

interface CaretPoint {
  readonly x: number;
  readonly y: number;
}

function measureCaretInSurface(surface: HTMLElement, editor: HTMLElement): CaretPoint | null {
  const surfaceRect = surface.getBoundingClientRect();
  if (surfaceRect.width <= 0 || surfaceRect.height <= 0) return null;

  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const anchor = selection.anchorNode;
    if (anchor && editor.contains(anchor)) {
      const range = selection.getRangeAt(0).cloneRange();
      range.collapse(false);

      const rects = range.getClientRects();
      const rect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
      if (rect && (rect.height > 0 || rect.left > 0 || rect.top > 0)) {
        return {
          x: rect.left - surfaceRect.left,
          y: rect.top - surfaceRect.top + Math.max(8, rect.height * 0.5),
        };
      }

      const containerEl =
        range.startContainer instanceof HTMLElement
          ? range.startContainer
          : range.startContainer.parentElement;
      if (containerEl && editor.contains(containerEl)) {
        const elRect = containerEl.getBoundingClientRect();
        const style = window.getComputedStyle(containerEl);
        const padLeft = Number.parseFloat(style.paddingLeft) || 0;
        return {
          x: elRect.left + padLeft - surfaceRect.left,
          y: elRect.top - surfaceRect.top + Math.max(10, Math.min(24, elRect.height * 0.5)),
        };
      }
    }
  }

  const editorRect = editor.getBoundingClientRect();
  const editorStyle = window.getComputedStyle(editor);
  const padLeft = Number.parseFloat(editorStyle.paddingLeft) || 0;
  return {
    x: editorRect.left + padLeft - surfaceRect.left,
    y: editorRect.top - surfaceRect.top + 14,
  };
}

class PlatenComposerInstance {
  private readonly layer: HTMLDivElement;
  private readonly capsule: HTMLButtonElement;
  private readonly strikesLayer: HTMLDivElement;
  private readonly audio = new PlatenAudio();
  private readonly unobserveSurface: () => void;
  private unobserveEditor: (() => void) | null = null;

  private editor: HTMLElement | null = null;
  private form: HTMLFormElement | null = null;

  private lampOn: boolean;
  private soundOn: boolean;
  private composing = false;
  private bellRung = false;

  private targetX = CAPSULE_EDGE_MARGIN;
  private currentX = CAPSULE_EDGE_MARGIN;
  private velX = 0;
  private returning = false;
  private rafId: number | null = null;

  private strikeTimer: number | null = null;
  private dipTimer: number | null = null;
  private bumpTimer: number | null = null;
  private feedTimer: number | null = null;

  constructor(private readonly surface: HTMLElement) {
    this.lampOn = readStorage(LAMP_STORAGE_KEY, true);
    this.soundOn = readStorage(SOUND_STORAGE_KEY, false);

    this.surface.dataset.weftPlaten = "true";
    this.surface.dataset.weftPlatenLamp = this.lampOn ? "on" : "off";
    this.surface.dataset.weftPlatenFocused = "false";

    this.layer = document.createElement("div");
    this.layer.className = "weft-platen-layer";
    this.layer.dataset.weftPlatenLayer = "true";
    this.layer.setAttribute("aria-hidden", "true");

    const slot = document.createElement("div");
    slot.className = "weft-platen-slot";

    const vignette = document.createElement("div");
    vignette.className = "weft-platen-vignette";

    const beam = document.createElement("div");
    beam.className = "weft-platen-beam";

    this.strikesLayer = document.createElement("div");
    this.strikesLayer.className = "weft-platen-strikes";

    const rail = document.createElement("div");
    rail.className = "weft-platen-rail";

    const capsuleTrack = document.createElement("div");
    capsuleTrack.className = "weft-platen-capsule-track";

    this.capsule = document.createElement("button");
    this.capsule.type = "button";
    this.capsule.tabIndex = -1;
    this.capsule.className = "weft-platen-capsule";
    this.capsule.dataset.weftPlatenCapsule = "true";
    this.updateCapsuleTitle();

    const hammer = document.createElement("span");
    hammer.className = "weft-platen-hammer";

    const housing = document.createElement("span");
    housing.className = "weft-platen-housing";

    const dots = document.createElement("span");
    dots.className = "weft-platen-dots";
    dots.append(
      document.createElement("i"),
      document.createElement("i"),
      document.createElement("i"),
    );
    housing.appendChild(dots);

    const emitter = document.createElement("span");
    emitter.className = "weft-platen-emitter";

    this.capsule.append(hammer, housing, emitter);
    capsuleTrack.appendChild(this.capsule);

    this.layer.append(slot, vignette, beam, this.strikesLayer, rail, capsuleTrack);
    this.surface.appendChild(this.layer);

    this.capsule.addEventListener("pointerdown", this.onCapsulePointerDown);
    this.capsule.addEventListener("click", this.onCapsuleClick);
    this.capsule.addEventListener("contextmenu", this.onCapsuleContextMenu);
    document.addEventListener("selectionchange", this.onSelectionChange);

    this.unobserveSurface = observeResize(this.surface, () => {
      this.syncLayout();
    });

    this.bindEditor();
    this.syncLayout();
    this.applyCoordinates(this.currentX, 40);
  }

  private updateCapsuleTitle(): void {
    const lampLabel = this.lampOn ? "开" : "关";
    const soundLabel = this.soundOn ? "开" : "关";
    this.capsule.title = `点击开关台灯（当前：${lampLabel}）· 右键开关机械键声（当前：${soundLabel}）`;
  }

  bindEditor(): void {
    const nextEditor = this.surface.querySelector<HTMLElement>(EDITOR_SELECTOR);
    if (nextEditor !== this.editor) {
      this.unbindEditorListeners();
      this.editor = nextEditor;
      if (this.editor) {
        this.editor.addEventListener("focus", this.onFocus);
        this.editor.addEventListener("blur", this.onBlur);
        this.editor.addEventListener("input", this.onInput);
        this.editor.addEventListener("keydown", this.onKeyDown);
        this.editor.addEventListener("keyup", this.onCaretEvent);
        this.editor.addEventListener("click", this.onCaretEvent);
        this.editor.addEventListener("compositionstart", this.onCompositionStart);
        this.editor.addEventListener("compositionend", this.onCompositionEnd);
        this.unobserveEditor = observeResize(this.editor, () => {
          this.syncLayout();
        });

        if (document.activeElement === this.editor) {
          this.surface.dataset.weftPlatenFocused = "true";
        }
      }
    }

    const nextForm = this.surface.closest<HTMLFormElement>("form");
    if (nextForm !== this.form) {
      this.form?.removeEventListener("submit", this.onFormSubmit);
      this.form = nextForm;
      this.form?.addEventListener("submit", this.onFormSubmit);
    }

    this.syncLayout();
  }

  private unbindEditorListeners(): void {
    if (!this.editor) return;
    this.editor.removeEventListener("focus", this.onFocus);
    this.editor.removeEventListener("blur", this.onBlur);
    this.editor.removeEventListener("input", this.onInput);
    this.editor.removeEventListener("keydown", this.onKeyDown);
    this.editor.removeEventListener("keyup", this.onCaretEvent);
    this.editor.removeEventListener("click", this.onCaretEvent);
    this.editor.removeEventListener("compositionstart", this.onCompositionStart);
    this.editor.removeEventListener("compositionend", this.onCompositionEnd);
    this.unobserveEditor?.();
    this.unobserveEditor = null;
  }

  private clampX(rawX: number): number {
    const width = this.surface.clientWidth;
    if (width <= CAPSULE_EDGE_MARGIN * 2) return width * 0.5;
    return Math.max(CAPSULE_EDGE_MARGIN, Math.min(width - CAPSULE_EDGE_MARGIN, rawX));
  }

  private syncLayout(): void {
    this.surface.style.setProperty("--weft-platen-rail-y", `${TOP_RAIL_Y}px`);

    const clamped = this.clampX(this.targetX);
    if (clamped !== this.targetX) {
      this.targetX = clamped;
      this.ensureAnimation();
    }
  }

  private applyCoordinates(x: number, y?: number): void {
    this.surface.style.setProperty("--weft-platen-lx", `${x.toFixed(1)}px`);
    if (y !== undefined) {
      this.surface.style.setProperty("--weft-platen-ly", `${y.toFixed(1)}px`);
    }
  }

  private ensureAnimation(): void {
    if (prefersReducedMotion()) {
      this.currentX = this.targetX;
      this.velX = 0;
      this.returning = false;
      this.applyCoordinates(this.currentX);
      return;
    }
    if (this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(this.stepSpring);
  }

  private readonly stepSpring = (): void => {
    this.rafId = null;
    const stiffness = this.returning ? 0.13 : 0.28;
    const damping = this.returning ? 0.72 : 0.66;
    const force = (this.targetX - this.currentX) * stiffness;
    this.velX = (this.velX + force) * damping;
    this.currentX += this.velX;

    const settled = Math.abs(this.targetX - this.currentX) < 0.08 && Math.abs(this.velX) < 0.08;
    if (settled) {
      this.currentX = this.targetX;
      this.velX = 0;
      this.returning = false;
      this.applyCoordinates(this.currentX);
      return;
    }

    this.applyCoordinates(this.currentX);
    this.rafId = window.requestAnimationFrame(this.stepSpring);
  };

  private updateCaretTarget(strike: boolean): void {
    if (!this.editor) return;
    this.syncLayout();
    const point = measureCaretInSurface(this.surface, this.editor);
    if (!point) return;

    const nextX = this.clampX(point.x);
    if (nextX < this.targetX - 44) {
      this.returning = true;
      if (this.soundOn) this.audio.playReturn();
    }
    this.targetX = nextX;
    this.applyCoordinates(this.currentX, point.y);
    this.ensureAnimation();

    const width = this.surface.clientWidth || 1;
    const nearEdge = nextX > width * 0.84;
    this.capsule.dataset.bell = nearEdge ? "true" : "false";
    if (nearEdge && !this.bellRung) {
      this.bellRung = true;
      if (this.soundOn) this.audio.playBell();
    } else if (!nearEdge) {
      this.bellRung = false;
    }

    if (strike && !this.composing) {
      this.triggerStrike(point.x, point.y);
    }
  }

  private triggerStrike(impactX: number, impactY: number): void {
    this.capsule.dataset.striking = "true";
    if (this.strikeTimer !== null) window.clearTimeout(this.strikeTimer);
    this.strikeTimer = window.setTimeout(() => {
      this.capsule.dataset.striking = "false";
      this.strikeTimer = null;
    }, 68);

    if (!prefersReducedMotion()) {
      this.surface.dataset.weftPlatenDip = "true";
      if (this.dipTimer !== null) window.clearTimeout(this.dipTimer);
      this.dipTimer = window.setTimeout(() => {
        delete this.surface.dataset.weftPlatenDip;
        this.dipTimer = null;
      }, 55);

      const dot = document.createElement("span");
      dot.className = "weft-platen-impact";
      dot.style.left = `${impactX.toFixed(1)}px`;
      dot.style.top = `${impactY.toFixed(1)}px`;
      this.strikesLayer.appendChild(dot);
      window.setTimeout(() => dot.remove(), 175);
    }
  }

  private triggerLineBump(): void {
    if (prefersReducedMotion()) return;
    delete this.surface.dataset.weftPlatenLineBump;
    void this.surface.offsetWidth;
    this.surface.dataset.weftPlatenLineBump = "true";
    if (this.bumpTimer !== null) window.clearTimeout(this.bumpTimer);
    this.bumpTimer = window.setTimeout(() => {
      delete this.surface.dataset.weftPlatenLineBump;
      this.bumpTimer = null;
    }, 170);
  }

  private triggerFeed(): void {
    this.surface.dataset.weftPlatenFeeding = "true";
    this.returning = true;
    this.targetX = CAPSULE_EDGE_MARGIN;
    this.ensureAnimation();
    if (this.soundOn) this.audio.playReturn();

    if (this.feedTimer !== null) window.clearTimeout(this.feedTimer);
    this.feedTimer = window.setTimeout(() => {
      delete this.surface.dataset.weftPlatenFeeding;
      this.feedTimer = null;
    }, 260);
  }

  private readonly onCapsulePointerDown = (event: PointerEvent): void => {
    // Keep editor focus intact when clicking the lamp toggle capsule.
    event.preventDefault();
  };

  private readonly onCapsuleClick = (event: MouseEvent): void => {
    event.stopPropagation();
    this.lampOn = !this.lampOn;
    this.surface.dataset.weftPlatenLamp = this.lampOn ? "on" : "off";
    writeStorage(LAMP_STORAGE_KEY, this.lampOn);
    this.updateCapsuleTitle();
    if (this.soundOn) this.audio.playStrike(480, 0.022);
  };

  private readonly onCapsuleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.soundOn = !this.soundOn;
    writeStorage(SOUND_STORAGE_KEY, this.soundOn);
    this.updateCapsuleTitle();
    if (this.soundOn) this.audio.playStrike(310, 0.03);
  };

  private readonly onFocus = (): void => {
    this.surface.dataset.weftPlatenFocused = "true";
    this.updateCaretTarget(false);
  };

  private readonly onBlur = (): void => {
    this.surface.dataset.weftPlatenFocused = "false";
  };

  private readonly onCompositionStart = (): void => {
    this.composing = true;
  };

  private readonly onCompositionEnd = (): void => {
    this.composing = false;
    this.updateCaretTarget(true);
    if (this.soundOn) this.audio.playStrike(200, 0.036);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Enter" && event.shiftKey && !event.isComposing) {
      this.triggerLineBump();
      this.returning = true;
      if (this.soundOn) this.audio.playReturn();
    } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      // Allow time for submit or clear if the composer sends on Enter.
      window.setTimeout(() => {
        if (this.editor && this.editor.textContent?.trim() === "") {
          this.triggerFeed();
        }
      }, 24);
    }
  };

  private readonly onInput = (event: Event): void => {
    const inputEvent = event as InputEvent;
    const isDelete =
      typeof inputEvent.inputType === "string" && inputEvent.inputType.startsWith("delete");
    const isInsert = !isDelete;

    if (!this.composing && this.soundOn) {
      if (isDelete) this.audio.playStrike(135, 0.022);
      else if (inputEvent.data === " ") this.audio.playStrike(150, 0.026);
      else this.audio.playStrike(195, 0.036);
    }

    this.updateCaretTarget(isInsert);
  };

  private readonly onCaretEvent = (): void => {
    this.updateCaretTarget(false);
  };

  private readonly onSelectionChange = (): void => {
    if (!this.editor || document.activeElement !== this.editor) return;
    this.updateCaretTarget(false);
  };

  private readonly onFormSubmit = (): void => {
    this.triggerFeed();
  };

  dispose(): void {
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    if (this.strikeTimer !== null) window.clearTimeout(this.strikeTimer);
    if (this.dipTimer !== null) window.clearTimeout(this.dipTimer);
    if (this.bumpTimer !== null) window.clearTimeout(this.bumpTimer);
    if (this.feedTimer !== null) window.clearTimeout(this.feedTimer);

    this.unbindEditorListeners();
    this.form?.removeEventListener("submit", this.onFormSubmit);
    this.capsule.removeEventListener("pointerdown", this.onCapsulePointerDown);
    this.capsule.removeEventListener("click", this.onCapsuleClick);
    this.capsule.removeEventListener("contextmenu", this.onCapsuleContextMenu);
    document.removeEventListener("selectionchange", this.onSelectionChange);

    this.unobserveSurface();
    this.audio.dispose();
    this.layer.remove();

    delete this.surface.dataset.weftPlaten;
    delete this.surface.dataset.weftPlatenLamp;
    delete this.surface.dataset.weftPlatenFocused;
    delete this.surface.dataset.weftPlatenDip;
    delete this.surface.dataset.weftPlatenLineBump;
    delete this.surface.dataset.weftPlatenFeeding;
    this.surface.style.removeProperty("--weft-platen-lx");
    this.surface.style.removeProperty("--weft-platen-ly");
    this.surface.style.removeProperty("--weft-platen-rail-y");
  }
}

export function startPlatenComposer(root: ParentNode = document): () => void {
  if (typeof document === "undefined") return () => {};

  const instances = new Map<HTMLElement, PlatenComposerInstance>();

  const reconcile = (): void => {
    const surfaces = new Set(root.querySelectorAll<HTMLElement>(SURFACE_SELECTOR));

    for (const [surface, instance] of instances) {
      if (!surfaces.has(surface) || !surface.isConnected) {
        instance.dispose();
        instances.delete(surface);
      } else {
        instance.bindEditor();
      }
    }

    for (const surface of surfaces) {
      if (instances.has(surface)) continue;
      if (!surface.querySelector(EDITOR_SELECTOR)) continue;
      instances.set(surface, new PlatenComposerInstance(surface));
    }
  };

  reconcile();

  const observerTarget = root instanceof Document ? (root.body ?? root.documentElement) : root;
  const observer =
    typeof MutationObserver === "function" && observerTarget
      ? new MutationObserver(() => {
          reconcile();
        })
      : null;

  observer?.observe(observerTarget, {
    childList: true,
    subtree: true,
  });

  return () => {
    observer?.disconnect();
    for (const instance of instances.values()) {
      instance.dispose();
    }
    instances.clear();
  };
}
