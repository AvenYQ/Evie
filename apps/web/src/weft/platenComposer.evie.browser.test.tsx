import { describe, expect, it } from "vite-plus/test";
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
    },
  };
}

describe("platenComposer", () => {
  it("mounts the rail, carriage capsule, and upward T-hammer on composer main surface", () => {
    using fixture = createComposerFixture();

    expect(fixture.mainSurface.dataset.weftPlaten).toBe("true");
    expect(fixture.mainSurface.dataset.weftPlatenLamp).toBe("on");
    expect(fixture.mainSurface.querySelector("[data-weft-platen-layer]")).not.toBeNull();
    expect(fixture.mainSurface.querySelector(".weft-platen-rail")).not.toBeNull();
    expect(fixture.mainSurface.querySelector(".weft-platen-hammer")).not.toBeNull();
    expect(fixture.mainSurface.querySelector("[data-weft-platen-capsule]")).not.toBeNull();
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

    fixture.stop();

    expect(fixture.mainSurface.dataset.weftPlaten).toBeUndefined();
    expect(fixture.mainSurface.querySelector("[data-weft-platen-layer]")).toBeNull();
  });
});
