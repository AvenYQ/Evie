import { describe, expect, it, vi } from "vite-plus/test";
import { startPlatenComposer } from "./platenComposer";

function createComposerFixture(): {
  readonly form: HTMLFormElement;
  readonly mainSurface: HTMLDivElement;
  readonly editor: HTMLDivElement;
  readonly stop: () => void;
  [Symbol.dispose](): void;
} {
  window.localStorage.removeItem("weft:platen-lamp");
  window.localStorage.removeItem("weft:platen-sound");
  document.documentElement.setAttribute("data-theme-id", "evie-craft");

  const form = document.createElement("form");
  const mainSurface = document.createElement("div");
  mainSurface.dataset.chatComposerMainSurface = "true";
  mainSurface.style.position = "relative";
  mainSurface.style.width = "640px";
  mainSurface.style.minHeight = "120px";

  const surface = document.createElement("div");
  surface.dataset.chatComposerSurface = "true";
  surface.dataset.chatComposerMobileCollapsed = "false";
  surface.style.padding = "12px 16px";

  const editor = document.createElement("div");
  editor.className = "composer-tiptap";
  editor.contentEditable = "true";
  editor.style.minHeight = "44px";
  editor.style.fontSize = "14px";
  editor.style.lineHeight = "22px";
  editor.textContent = "Hello Inkrail";

  const footer = document.createElement("div");
  footer.style.height = "36px";

  surface.append(editor, footer);
  mainSurface.appendChild(surface);
  form.appendChild(mainSurface);
  document.body.appendChild(form);

  let stopPlaten: (() => void) | null = startPlatenComposer(document);
  const stop = () => {
    stopPlaten?.();
    stopPlaten = null;
  };

  return {
    form,
    mainSurface,
    editor,
    stop,
    [Symbol.dispose]() {
      stop();
      form.remove();
      document.documentElement.removeAttribute("data-theme-id");
    },
  };
}

describe("platenComposer", () => {
  it("mounts the matte rail, carriage cursor, and downward T-striker without legacy vignette DOM", () => {
    using fixture = createComposerFixture();

    expect(fixture.mainSurface.dataset.weftPlaten).toBe("true");
    expect(fixture.mainSurface.dataset.weftPlatenLamp).toBe("on");
    expect(fixture.mainSurface.querySelector("[data-weft-platen-layer]")).not.toBeNull();
    expect(fixture.mainSurface.querySelector(".weft-platen-rail")).not.toBeNull();
    expect(fixture.mainSurface.querySelector(".weft-platen-hammer")).not.toBeNull();
    expect(fixture.mainSurface.querySelector("[data-weft-platen-capsule]")).not.toBeNull();
    expect(fixture.mainSurface.querySelector(".weft-platen-vignette")).toBeNull();
  });

  it("toggles the lamp when clicking the carriage capsule and persists state", () => {
    using fixture = createComposerFixture();

    const capsule = fixture.mainSurface.querySelector<HTMLButtonElement>(
      "[data-weft-platen-capsule]",
    );
    expect(capsule).not.toBeNull();

    capsule!.click();
    expect(fixture.mainSurface.dataset.weftPlatenLamp).toBe("off");
    expect(window.localStorage.getItem("weft:platen-lamp")).toBe("off");

    capsule!.click();
    expect(fixture.mainSurface.dataset.weftPlatenLamp).toBe("on");
    expect(window.localStorage.getItem("weft:platen-lamp")).toBe("on");
  });

  it("triggers hammer strike on text input and removes all DOM on dispose", () => {
    using fixture = createComposerFixture();

    fixture.editor.focus();
    const range = document.createRange();
    range.selectNodeContents(fixture.editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    fixture.editor.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: "a" }),
    );

    const capsule = fixture.mainSurface.querySelector<HTMLButtonElement>(
      "[data-weft-platen-capsule]",
    );
    expect(fixture.mainSurface.dataset.weftPlatenFocused).toBe("true");
    expect(capsule?.dataset.striking).toBe("true");
    // Position updates move the promoted track/beam directly without invalidating composer root styles.
    expect(fixture.mainSurface.style.getPropertyValue("--weft-platen-lx")).toBe("");
    expect(fixture.mainSurface.style.getPropertyValue("--weft-platen-ly")).toBe("");

    fixture.stop();

    expect(fixture.mainSurface.dataset.weftPlaten).toBeUndefined();
    expect(fixture.mainSurface.querySelector("[data-weft-platen-layer]")).toBeNull();
  });

  it("exists only in the Evie craft theme and follows theme switches", async () => {
    using fixture = createComposerFixture();
    const layer = () => fixture.mainSurface.querySelector("[data-weft-platen-layer]");
    expect(layer()).not.toBeNull();

    document.documentElement.setAttribute("data-theme-id", "evie");
    await vi.waitFor(() => {
      expect(layer()).toBeNull();
      expect(fixture.mainSurface.dataset.weftPlaten).toBeUndefined();
    });

    document.documentElement.removeAttribute("data-theme-id");
    await vi.waitFor(() => {
      expect(layer()).toBeNull();
    });

    document.documentElement.setAttribute("data-theme-id", "evie-craft");
    await vi.waitFor(() => {
      expect(layer()).not.toBeNull();
    });
  });
});
