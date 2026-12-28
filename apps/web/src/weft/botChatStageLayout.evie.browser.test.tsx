import "../index.css";
import "./weft.css";

import { describe, expect, it } from "vite-plus/test";
import { render } from "../../test/render";

describe("Bot chat integrated stage vs ordinary chat differential header CSS", () => {
  it("keeps ordinary chat topbar at 52px while collapsing Bot chat topbar (0px web, 22px Electron drag-region)", async () => {
    await using screen = await render(
      <div className="grid grid-cols-3 gap-4 bg-background p-4">
        <div data-chat-column="">
          <header
            data-chat-header=""
            data-testid="ordinary-header"
            className="flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center px-4"
          >
            <span>Ordinary chat</span>
          </header>
        </div>

        <div data-chat-column="">
          <header
            data-chat-header=""
            data-testid="bot-web-header"
            className="flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center px-4"
          >
            <div data-bot-chat-header="true">Hidden pill</div>
          </header>
          <section data-bot-stage-header="true">Integrated Web Stage</section>
        </div>

        <div data-chat-column="">
          <header
            data-chat-header=""
            data-testid="bot-electron-header"
            className="drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center px-4"
          >
            <div data-bot-chat-header="true">Hidden pill</div>
          </header>
          <section data-bot-stage-header="true">Integrated Electron Stage</section>
        </div>
      </div>,
      { router: false },
    );

    expect(
      screen.getByTestId("ordinary-header").element().getBoundingClientRect().height,
    ).toBeGreaterThanOrEqual(50);
    expect(
      screen.getByTestId("bot-web-header").element().getBoundingClientRect().height,
    ).toBeLessThanOrEqual(1);
    expect(screen.getByTestId("bot-electron-header").element().getBoundingClientRect().height).toBe(
      22,
    );
  });
});
