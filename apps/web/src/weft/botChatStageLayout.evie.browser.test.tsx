import "../index.css";
import "./weft.css";

import { describe, expect, it } from "vite-plus/test";
import { render } from "../../test/render";

describe("Bot chat floating Muse stage vs ordinary chat differential layout CSS", () => {
  it("keeps ordinary chat topbar at 52px while floating Bot chat header transparently with zero timeline compression and frosted capsule blur", async () => {
    await using screen = await render(
      <div className="grid grid-cols-3 gap-4 bg-background p-4">
        <div data-chat-column="" className="flex h-64 flex-col">
          <header
            data-chat-header=""
            data-testid="ordinary-header"
            className="flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center px-4"
          >
            <span>Ordinary chat</span>
          </header>
          <div data-testid="ordinary-timeline" className="messages-timeline-scroll min-h-0 flex-1">
            Ordinary messages
          </div>
        </div>

        <div data-chat-column="" className="flex h-64 flex-col">
          <header
            data-chat-header=""
            data-testid="bot-web-header"
            className="flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center px-4"
          >
            <div data-bot-chat-header="true">Hidden pill</div>
          </header>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <section
              data-bot-stage-header="true"
              data-bot-stage-size-preset="m"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-2"
            >
              <button
                type="button"
                data-testid="frosted-pill"
                data-frosted-capsule="true"
                className="rounded-full px-2.5 py-0.5 text-xs"
              >
                小鲸鱼
              </button>
            </section>
            <div data-testid="bot-web-timeline" className="messages-timeline-scroll min-h-0 flex-1">
              Bot web messages
            </div>
          </div>
        </div>

        <div data-chat-column="" className="flex h-64 flex-col">
          <header
            data-chat-header=""
            data-testid="bot-electron-header"
            className="drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center px-4"
          >
            <div data-bot-chat-header="true">Hidden pill</div>
          </header>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <section
              data-bot-stage-header="true"
              data-bot-stage-size-preset="s"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-2"
            >
              Floating Electron Stage
            </section>
            <div
              data-testid="bot-electron-timeline"
              className="messages-timeline-scroll min-h-0 flex-1"
            >
              Bot electron messages
            </div>
          </div>
        </div>
      </div>,
      { router: false },
    );

    const ordinaryHeader = screen.getByTestId("ordinary-header").element();
    const botWebHeader = screen.getByTestId("bot-web-header").element();
    const botElectronHeader = screen.getByTestId("bot-electron-header").element();
    const ordinaryTimeline = screen.getByTestId("ordinary-timeline").element();
    const botWebTimeline = screen.getByTestId("bot-web-timeline").element();
    const botElectronTimeline = screen.getByTestId("bot-electron-timeline").element();
    const frostedPill = screen.getByTestId("frosted-pill").element();

    expect(ordinaryHeader.getBoundingClientRect().height).toBeGreaterThanOrEqual(50);
    expect(botWebHeader.getBoundingClientRect().height).toBeLessThanOrEqual(1);
    expect(botElectronHeader.getBoundingClientRect().height).toBe(22);
    expect(getComputedStyle(botElectronHeader).position).toBe("absolute");

    // Both web & Electron Bot timelines extend all the way to full column height (zero compression).
    expect(botWebTimeline.getBoundingClientRect().height).toBeGreaterThan(
      ordinaryTimeline.getBoundingClientRect().height + 40,
    );
    expect(Math.round(botElectronTimeline.getBoundingClientRect().height)).toBe(
      Math.round(botWebTimeline.getBoundingClientRect().height),
    );

    // Top clearance scales cleanly with preset while scrolled content can pass behind the floating stage.
    expect(getComputedStyle(botWebTimeline).paddingTop).toBe("62px");
    expect(getComputedStyle(botElectronTimeline).paddingTop).toBe("48px");
    expect(getComputedStyle(frostedPill).backdropFilter).toContain("blur(");
  });
});
