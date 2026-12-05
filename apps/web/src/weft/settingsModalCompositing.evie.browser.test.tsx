import "../index.css";
import "./weft.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../test/render";
import { BrowserSurfaceSlot } from "../browser/BrowserSurfaceSlot";
import { AppRouteModal } from "../components/AppRouteModal";
import { SettingsPageContainer } from "../components/settings/settingsLayout";
import { Dialog, DialogPopup } from "../components/ui/dialog";
import { ScrollArea } from "../components/ui/scroll-area";
import { startPromptSuggestionMotion } from "./promptSuggestionMotion";

vi.mock("../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
}));

describe("settings modal compositing stability", () => {
  it("removes backdrop blur and scroll masks on AppRouteModal Settings scrollers", async () => {
    await using _screen = await render(
      <AppRouteModal label="Settings">
        <div className="relative flex min-h-0 flex-1">
          <nav className="flex w-60 shrink-0 flex-col bg-sidebar">
            <ScrollArea scrollFade className="h-auto min-h-0 flex-1">
              <div className="h-96">Nav items</div>
            </ScrollArea>
          </nav>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <SettingsPageContainer>
              <div className="h-[1400px]">
                Settings content
                <div data-testid="nested-scroll-area" className="h-40">
                  <ScrollArea scrollFade chainVerticalScroll>
                    <div className="h-96">Nested list</div>
                  </ScrollArea>
                </div>
              </div>
            </SettingsPageContainer>
          </div>
        </div>
      </AppRouteModal>,
      { router: "/settings/general" },
    );

    const modal = page.getByRole("dialog", { name: "Settings" }).element() as HTMLElement;
    const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]');
    const scroller = modal.querySelector<HTMLElement>("[data-settings-page-scroll]");
    const navViewport = modal.querySelector<HTMLElement>('nav [data-slot="scroll-area-viewport"]');
    const nestedViewport = modal.querySelector<HTMLElement>(
      '[data-testid="nested-scroll-area"] [data-slot="scroll-area-viewport"]',
    );

    expect(backdrop).not.toBeNull();
    expect(scroller).not.toBeNull();
    expect(navViewport).not.toBeNull();
    expect(nestedViewport).not.toBeNull();

    const backdropStyle = getComputedStyle(backdrop!);
    expect(backdropStyle.backdropFilter).toBe("none");
    expect(backdropStyle.transitionProperty).toBe("opacity");

    expect(getComputedStyle(modal).isolation).toBe("isolate");

    const scrollerStyle = getComputedStyle(scroller!);
    expect(scrollerStyle.maskImage).toBe("none");
    expect(scrollerStyle.overscrollBehaviorY).toBe("contain");
    expect(scrollerStyle.contain).toBe("layout paint");
    expect(scrollerStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

    const navStyle = getComputedStyle(navViewport!);
    expect(navStyle.maskImage).toBe("none");
    expect(navStyle.overscrollBehaviorY).toBe("contain");

    const nestedStyle = getComputedStyle(nestedViewport!);
    expect(nestedStyle.maskImage).toBe("none");
    expect(nestedStyle.overscrollBehaviorY).toBe("auto");
  });

  it("keeps backdrop blur on regular non-AppRouteModal dialogs", async () => {
    await using _screen = await render(
      <Dialog open>
        <DialogPopup>
          <p>Confirm action</p>
        </DialogPopup>
      </Dialog>,
      { router: false },
    );

    const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]');
    expect(backdrop).not.toBeNull();
    expect(getComputedStyle(backdrop!).backdropFilter).toContain("blur(4px)");
  });

  it("pauses background prompt suggestion animation while its ancestor is inert", async () => {
    using _timers = fakeTimers();
    await using screen = await render(
      <div data-testid="background-root">
        <div data-chat-composer-main-surface="true" className="relative h-24 w-96">
          <span data-weft-prompt-suggestion="true">
            <span data-weft-suggestion-text="true">Keep running tests</span>
          </span>
        </div>
      </div>,
      { router: false },
    );

    const backgroundRoot = screen.container.querySelector<HTMLElement>(
      '[data-testid="background-root"]',
    )!;
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    const stopMotion = startPromptSuggestionMotion();
    try {
      await vi.advanceTimersByTimeAsync(50);
      expect(rafSpy.mock.calls.length).toBeGreaterThan(0);

      backgroundRoot.setAttribute("inert", "");
      await Promise.resolve();
      rafSpy.mockClear();

      await vi.advanceTimersByTimeAsync(120);
      expect(rafSpy).not.toHaveBeenCalled();

      backgroundRoot.removeAttribute("inert");
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(50);
      expect(rafSpy.mock.calls.length).toBeGreaterThan(0);
    } finally {
      stopMotion();
      rafSpy.mockRestore();
    }
  });

  it("skips BrowserSurfaceSlot layout reads when an unrelated scroll container scrolls", async () => {
    await using screen = await render(
      <div>
        <div data-testid="slot-ancestor" className="h-40 overflow-y-auto">
          <BrowserSurfaceSlot tabId="tab-1" visible className="h-32 w-64" />
        </div>
        <div data-settings-page-scroll className="h-40 overflow-y-auto">
          <div className="h-96">Unrelated scroller</div>
        </div>
      </div>,
      { router: false },
    );

    const slot = screen.container.querySelector<HTMLElement>(
      '[data-browser-surface-slot="tab-1"]',
    )!;
    const ancestor = screen.container.querySelector<HTMLElement>('[data-testid="slot-ancestor"]')!;
    const unrelated = screen.container.querySelector<HTMLElement>("[data-settings-page-scroll]")!;

    const rectSpy = vi.spyOn(slot, "getBoundingClientRect");
    rectSpy.mockClear();

    unrelated.dispatchEvent(new Event("scroll"));
    expect(rectSpy).not.toHaveBeenCalled();

    ancestor.dispatchEvent(new Event("scroll"));
    expect(rectSpy).toHaveBeenCalledTimes(1);
    rectSpy.mockRestore();
  });
});
