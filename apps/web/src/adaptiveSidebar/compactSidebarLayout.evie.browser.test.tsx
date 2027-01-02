import "../index.css";
import "../weft/weft.css";
import "./adaptiveSidebar.css";

import {
  ChartNoAxesColumnIcon,
  CircleDotIcon,
  FolderIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
} from "lucide-react";
import { BotAvatar } from "@t3tools/tasks-web/bots";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import type { CSSProperties } from "react";
import {
  AdaptiveSidebarToggleButton,
  setSidebarCompactForTests,
  toggleSidebarCompact,
  useAdaptiveSidebar,
  useSidebarCompact,
} from "./adaptiveSidebar";
import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { Sidebar, SidebarProvider, SidebarRail } from "../components/ui/sidebar";
import { TooltipProvider } from "../components/ui/tooltip";

describe("Evie compact collapsed sidebar rail layout", () => {
  it("hides duplicate fixedHeader search bar and centers all footer icons including Update pill", async () => {
    await page.viewport(320, 900);
    document.documentElement.classList.add("dark");

    try {
      await using screen = await render(
        <div
          data-sidebar-compact="true"
          style={{
            width: 92,
            height: 820,
            background: "var(--sidebar)",
            borderRight: "1px solid var(--sidebar-border)",
          }}
          className="flex flex-col"
        >
          <div data-app-sidebar="" className="flex h-full w-full flex-col">
            <div data-sidebar="sidebar" className="flex h-full w-full flex-col bg-sidebar">
              {/* Mirrors SidebarFolderDrop > [SidebarChromeHeader, fixedHeader, ScrollArea, SidebarFooter] */}
              <div className="flex h-full min-h-0 flex-1 flex-col">
                <div className="drag-region relative flex h-11 shrink-0 flex-row items-center gap-2 pr-3">
                  <span className="text-sm font-semibold">Evie</span>
                </div>

                {/* Upstream fixedHeader search + new-thread bar (must be hidden in compact mode) */}
                <div className="w-full shrink-0" data-testid="upstream-fixed-header">
                  <div data-sidebar="group" className="flex flex-col p-2">
                    <div className="flex items-center gap-1.5">
                      <div className="flex flex-1 items-center gap-1 rounded-md border px-2 py-1">
                        <SearchIcon className="size-4" />
                        <input type="search" role="combobox" aria-label="Search chats" />
                      </div>
                      <button type="button" aria-label="New chat">
                        <SquarePenIcon className="size-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Mirrors real ScrollArea (ScrollAreaPrimitive.Root emits no data-slot="scroll-area", only viewport does) */}
                <div className="relative size-full min-h-0 flex-1 overflow-hidden">
                  <div data-slot="scroll-area-viewport" className="h-full overflow-y-auto">
                    <div
                      data-slot="sidebar-content"
                      data-sidebar="content"
                      className="flex flex-col"
                    >
                      <div data-sidebar="group" data-testid="sidebar-fixed-sections">
                        <div
                          data-testid="sidebar-bots-compact-rail"
                          className="flex flex-col items-center gap-1.5 px-1 py-1"
                        >
                          <button
                            type="button"
                            data-testid="compact-rail-search"
                            aria-label="Search"
                            className="inline-flex size-10 items-center justify-center rounded-xl text-sidebar-muted-foreground"
                          >
                            <SearchIcon className="size-4" />
                          </button>
                          <div aria-hidden className="h-px w-6 bg-sidebar-border/60" />
                          <button
                            type="button"
                            data-testid="compact-bot-pinned-item"
                            className="relative inline-flex size-12 items-center justify-center rounded-2xl bg-sidebar-row-active"
                          >
                            <BotAvatar
                              botId="bot:pinned"
                              appearance={{
                                shape: "capsule",
                                color: "navy",
                                accessory: "none",
                                avatarEngine: "openbot-glass",
                                avatarIcon: "bull",
                                avatarColor: "#5C6BC0",
                              }}
                              size={38}
                              state="idle"
                            />
                          </button>
                          <div aria-hidden className="h-px w-5 bg-sidebar-border/55" />
                          {(
                            [
                              ["bot:a", "openbot-fluffy", "cloud", "#8B6CE8"],
                              ["bot:b", "openbot-fluffy", "ghost", "#4E9A74"],
                              ["bot:c", "openbot-glass", "cat", "#2FA4A9"],
                              ["bot:d", "openbot-fluffy", "bunny", "#E09F3E"],
                            ] as const
                          ).map(([id, engine, icon, color]) => (
                            <button
                              key={id}
                              type="button"
                              data-testid="compact-bot-item"
                              className="relative inline-flex size-10 items-center justify-center rounded-xl"
                            >
                              <BotAvatar
                                botId={id}
                                appearance={{
                                  shape: "capsule",
                                  color: "purple",
                                  accessory: "none",
                                  avatarEngine: engine,
                                  avatarIcon: icon,
                                  avatarColor: color,
                                }}
                                size={32}
                                state="idle"
                              />
                            </button>
                          ))}
                          <button
                            type="button"
                            aria-label="New bot"
                            className="mt-0.5 inline-flex size-10 items-center justify-center rounded-xl border border-dashed border-sidebar-border/75 text-sidebar-muted-foreground"
                          >
                            <PlusIcon className="size-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mirrors real SidebarChromeFooter: auxiliary banner div + Electron drag-region wrapper around SidebarMenu */}
                <div data-sidebar="footer" className="@container flex flex-col p-2">
                  <div data-testid="footer-banner-slot" className="-mb-1 flex flex-col gap-2">
                    <span>Provider update</span>
                  </div>
                  <div className="drag-region" data-testid="footer-drag-wrapper">
                    <ul data-sidebar="menu" className="flex flex-row items-center gap-1">
                      <li data-sidebar="menu-item">
                        <button
                          type="button"
                          data-sidebar="menu-button"
                          data-testid="footer-settings"
                          className="inline-flex items-center text-sidebar-muted-foreground"
                        >
                          <SettingsIcon className="size-4" />
                          <span>Settings</span>
                        </button>
                      </li>
                      <li data-sidebar="menu-item">
                        <button
                          type="button"
                          data-sidebar="menu-button"
                          data-testid="footer-prs"
                          className="inline-flex items-center text-sidebar-muted-foreground"
                        >
                          <FolderIcon className="size-4" />
                          <span>Pull requests</span>
                        </button>
                      </li>
                      <li data-sidebar="menu-item">
                        <button
                          type="button"
                          data-sidebar="menu-button"
                          data-testid="footer-issues"
                          className="inline-flex items-center text-sidebar-muted-foreground"
                        >
                          <CircleDotIcon className="size-4" />
                          <span>Issues</span>
                        </button>
                      </li>
                      <li data-sidebar="menu-item">
                        <button
                          type="button"
                          data-sidebar="menu-button"
                          data-testid="footer-usage"
                          className="inline-flex items-center text-sidebar-muted-foreground"
                        >
                          <ChartNoAxesColumnIcon className="size-4" />
                          <span>Usage</span>
                        </button>
                      </li>
                      <li data-sidebar="menu-item" className="ml-auto shrink-0">
                        <button
                          type="button"
                          data-testid="footer-update"
                          className="inline-flex size-8 items-center justify-center rounded-full text-sidebar-muted-foreground"
                        >
                          <RefreshCwIcon className="size-4" />
                        </button>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>,
        { router: false },
      );

      // 1. Upstream fixedHeader search bar is completely hidden (no duplicate search icon or side-by-side icons),
      //    and auxiliary footer banners stay hidden while the Electron `.drag-region` footer menu stays visible.
      const upstreamHeader = screen.getByTestId("upstream-fixed-header").element();
      expect(window.getComputedStyle(upstreamHeader).display).toBe("none");
      expect(upstreamHeader.getBoundingClientRect().height).toBe(0);

      const footerBanner = screen.getByTestId("footer-banner-slot").element();
      expect(window.getComputedStyle(footerBanner).display).toBe("none");

      const footerMenu = screen.container.querySelector<HTMLElement>(
        '[data-sidebar="footer"] [data-sidebar="menu"]',
      )!;
      expect(window.getComputedStyle(footerMenu).opacity).toBe("1");
      expect(window.getComputedStyle(footerMenu).pointerEvents).not.toBe("none");

      // Top titlebar brand text retracts cleanly without affecting footer.
      const topBrand = screen.container.querySelector<HTMLElement>(".drag-region > span")!;
      expect(window.getComputedStyle(topBrand).opacity).toBe("0");

      // 2. Single compact search icon is visible and centered on the 92px rail axis.
      const sidebarRect = screen.container
        .querySelector<HTMLElement>('[data-sidebar="sidebar"]')!
        .getBoundingClientRect();
      const railCenterX = sidebarRect.left + sidebarRect.width / 2;

      const compactSearch = screen.getByTestId("compact-rail-search").element();
      const compactSearchRect = compactSearch.getBoundingClientRect();
      expect(compactSearchRect.width).toBeGreaterThan(0);
      expect(
        Math.abs(compactSearchRect.left + compactSearchRect.width / 2 - railCenterX),
      ).toBeLessThan(1.5);

      // 3. All footer buttons — including SidebarUpdatePill with `ml-auto` — align dead-center.
      for (const testId of [
        "footer-settings",
        "footer-prs",
        "footer-issues",
        "footer-usage",
        "footer-update",
      ]) {
        const rect = screen.getByTestId(testId).element().getBoundingClientRect();
        const buttonCenterX = rect.left + rect.width / 2;
        expect(
          Math.abs(buttonCenterX - railCenterX),
          `${testId} should be centered on rail axis`,
        ).toBeLessThan(1.5);
        expect(Math.round(rect.width)).toBe(40);
        expect(Math.round(rect.height)).toBe(40);
      }
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });

  it("keeps the top-left collapse button clickable over Electron drag regions and triggers directional iOS switch states", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    const onPointerEnter = vi.fn();

    function ToggleHarness() {
      const compact = useSidebarCompact();
      return (
        <div data-slot="sidebar-wrapper" data-sidebar-compact={String(compact)}>
          <div data-sidebar-control="">
            <AdaptiveSidebarToggleButton
              variant="ghost"
              className="pointer-events-auto"
              onPointerEnter={onPointerEnter}
              onToggle={toggleSidebarCompact}
            />
          </div>
          <button type="button" data-testid="compact-rail-expand" onClick={toggleSidebarCompact}>
            Expand
          </button>
        </div>
      );
    }

    await using screen = await render(<ToggleHarness />, { router: false });
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const trigger = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="sidebar-trigger"]',
    )!;

    // Must opt out of Electron titlebar drag-region hit-testing and forward tooltip/pointer props.
    expect(trigger.className).toContain("[-webkit-app-region:no-drag]");
    expect(trigger.getAttribute("aria-pressed")).toBe("true");

    await userEvent.hover(trigger);
    expect(onPointerEnter).toHaveBeenCalled();

    await userEvent.click(trigger);
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("true");
    expect(wrapper.getAttribute("data-sidebar-switching")).toBe("collapsing");

    await userEvent.click(screen.getByTestId("compact-rail-expand"));
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("false");
    expect(wrapper.getAttribute("data-sidebar-switching")).toBe("expanding");
  });

  it("strips Evie brand and back/forward buttons from SidebarChromeHeader and places collapse button in bottom-left SidebarChromeFooter", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
    });
    await page.viewport(1280, 800);
    setSidebarCompactForTests(false);

    let headerNewThreadClicks = 0;
    function ChromeHarness() {
      const compact = useSidebarCompact();
      return (
        <TooltipProvider>
          <SidebarProvider defaultOpen data-sidebar-compact={String(compact)}>
            <div data-app-sidebar="" style={{ width: 266 }}>
              <SidebarChromeHeader
                isElectron
                onNewThread={() => {
                  headerNewThreadClicks += 1;
                }}
              />
              <SidebarChromeFooter isElectron />
            </div>
          </SidebarProvider>
        </TooltipProvider>
      );
    }

    await using screen = await render(<ChromeHarness />);
    // Header has no brand wordmark link and no back/forward navigation arrows, and exposes Search + New Thread.
    expect(screen.container.querySelector('a[aria-label$="home"]')).toBeNull();
    expect(screen.container.querySelector('button[aria-label="Go back"]')).toBeNull();
    expect(screen.container.querySelector('button[aria-label="Go forward"]')).toBeNull();
    await userEvent.click(screen.getByTestId("sidebar-header-new-thread-button"));
    expect(headerNewThreadClicks).toBe(1);

    // Footer utility icon row keeps clean Settings -> Usage -> Collapse order with PR/Issues/Wrapped omitted.
    const collapseBtn = screen.getByTestId("sidebar-footer-collapse-button").element();
    const settingsBtn = screen.getByRole("button", { name: "Settings" }).element();
    const usageBtn = screen.getByRole("button", { name: "Usage" }).element();
    expect(settingsBtn.getBoundingClientRect().left).toBeLessThan(
      usageBtn.getBoundingClientRect().left,
    );
    expect(usageBtn.getBoundingClientRect().left).toBeLessThan(
      collapseBtn.getBoundingClientRect().left,
    );
    expect(screen.container.querySelector('button[aria-label="Pull requests"]')).toBeNull();
    expect(screen.container.querySelector('button[aria-label="Issues"]')).toBeNull();
    expect(screen.container.querySelector('button[aria-label="Wrapped 2026"]')).toBeNull();
    expect(collapseBtn.getAttribute("aria-pressed")).toBe("true");

    // Clicking toggles compact rail and back cleanly, switching label to Expand sidebar in compact mode.
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    await userEvent.click(collapseBtn);
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("true");
    expect(collapseBtn.getAttribute("aria-pressed")).toBe("false");
    expect(collapseBtn.getAttribute("aria-label")).toBe("Expand sidebar");
    const visibleTriggers = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[data-slot="sidebar-trigger"]'),
    ).filter((el) => el.getBoundingClientRect().width > 0);
    expect(visibleTriggers).toHaveLength(1);
    expect(visibleTriggers[0]).toBe(collapseBtn);

    await userEvent.click(collapseBtn);
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("false");
    expect(collapseBtn.getAttribute("aria-pressed")).toBe("true");
    expect(collapseBtn.getAttribute("aria-label")).toBe("Toggle main sidebar");
  });

  it("keeps data-sidebar-compact and --sidebar-width in sync across repeated rail drags over the compact threshold", async () => {
    using stack = new DisposableStack();
    stack.defer(() => {
      setSidebarCompactForTests(false);
      window.localStorage.removeItem("evie:sidebar-compact");
      window.localStorage.removeItem("t3code:thread-sidebar-width");
    });
    await page.viewport(1280, 800);
    window.localStorage.removeItem("t3code:thread-sidebar-width");
    setSidebarCompactForTests(false);

    function ResizableAdaptiveSidebarHarness() {
      const adaptive = useAdaptiveSidebar(1280);
      if (!adaptive) return null;
      return (
        <SidebarProvider
          defaultOpen
          data-panel-animations="false"
          data-sidebar-compact={String(adaptive.compact)}
          style={{ "--sidebar-width": adaptive.cssWidth } as CSSProperties}
        >
          <Sidebar
            side="left"
            collapsible="offcanvas"
            data-app-sidebar=""
            resizable={{
              collapseOnResize: false,
              dragWidth: adaptive.resizable.dragWidth,
              maxWidth: adaptive.resizable.maxWidth,
              minWidth: adaptive.resizable.minWidth,
              storageKey: "t3code:thread-sidebar-width",
              onResize: adaptive.resizable.onResize,
            }}
          >
            <div data-testid="sidebar-body">Body</div>
            <SidebarRail />
          </Sidebar>
          <div style={{ flex: 1 }} />
        </SidebarProvider>
      );
    }

    await using screen = await render(<ResizableAdaptiveSidebarHarness />, { router: false });
    const wrapper = screen.container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
    const rail = screen.container.querySelector<HTMLButtonElement>('[data-slot="sidebar-rail"]')!;
    const container = screen.container.querySelector<HTMLElement>(
      '[data-slot="sidebar-container"]',
    )!;

    // Synthetic pointer events have no active browser pointer to capture.
    rail.setPointerCapture = () => {};

    const dragRail = async (
      moves: ReadonlyArray<{
        readonly clientX: number;
        readonly expectCompact?: "true" | "false";
      }>,
      pointerId: number,
    ) => {
      const startX = Math.round(rail.getBoundingClientRect().left + 8);
      await act(() => {
        rail.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 1,
            clientX: startX,
            clientY: 200,
            pointerId,
            pointerType: "mouse",
          }),
        );
      });
      for (const move of moves) {
        await act(() => {
          rail.dispatchEvent(
            new PointerEvent("pointermove", {
              bubbles: true,
              cancelable: true,
              button: 0,
              buttons: 1,
              clientX: move.clientX,
              clientY: 200,
              pointerId,
              pointerType: "mouse",
            }),
          );
        });
        if (move.expectCompact !== undefined) {
          await expect
            .poll(() => wrapper.getAttribute("data-sidebar-compact"))
            .toBe(move.expectCompact);
        }
      }
      const endX = moves.at(-1)?.clientX ?? startX;
      await act(() => {
        rail.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 0,
            clientX: endX,
            clientY: 200,
            pointerId,
            pointerType: "mouse",
          }),
        );
      });
    };

    // 1. Expanded (256px) -> drag left past 170px threshold -> commits compact (92px + data-sidebar-compact="true").
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("false");
    expect(wrapper.style.getPropertyValue("--sidebar-width")).toBe("256px");
    expect(Math.round(container.getBoundingClientRect().width)).toBe(256);

    await dragRail([{ clientX: 210 }, { clientX: 120, expectCompact: "true" }], 11);
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("true");
    expect(wrapper.style.getPropertyValue("--sidebar-width")).toBe("92px");
    await expect.poll(() => Math.round(container.getBoundingClientRect().width)).toBe(92);

    // 2. Compact (92px) -> drag right past 170px threshold (below 256px) -> snaps & holds restored 256px.
    await dragRail([{ clientX: 160 }, { clientX: 220, expectCompact: "false" }], 12);
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("false");
    expect(wrapper.style.getPropertyValue("--sidebar-width")).toBe("256px");
    await expect.poll(() => Math.round(container.getBoundingClientRect().width)).toBe(256);

    // 3. Repeated back-and-forth across the threshold within one drag, ending compact, then expanding wider.
    await dragRail(
      [
        { clientX: 120, expectCompact: "true" },
        { clientX: 240, expectCompact: "false" },
        { clientX: 110, expectCompact: "true" },
      ],
      13,
    );
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("true");
    expect(wrapper.style.getPropertyValue("--sidebar-width")).toBe("92px");
    await expect.poll(() => Math.round(container.getBoundingClientRect().width)).toBe(92);

    await dragRail(
      [
        { clientX: 290, expectCompact: "false" },
        { clientX: 120, expectCompact: "true" },
        { clientX: 310, expectCompact: "false" },
      ],
      14,
    );
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("false");
    const widenedWidth = Math.round(
      Number.parseFloat(wrapper.style.getPropertyValue("--sidebar-width")),
    );
    expect(widenedWidth).toBeGreaterThanOrEqual(295);
    await expect.poll(() => Math.round(container.getBoundingClientRect().width)).toBe(widenedWidth);

    // 4. Drag interrupted by window blur after crossing threshold keeps width & compact attribute locked together.
    const blurStartX = Math.round(rail.getBoundingClientRect().left + 8);
    await act(() => {
      rail.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          clientX: blurStartX,
          clientY: 200,
          pointerId: 15,
          pointerType: "mouse",
        }),
      );
    });
    await act(() => {
      rail.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
          clientX: 110,
          clientY: 200,
          pointerId: 15,
          pointerType: "mouse",
        }),
      );
    });
    await expect.poll(() => wrapper.getAttribute("data-sidebar-compact")).toBe("true");
    await act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(wrapper.getAttribute("data-sidebar-compact")).toBe("true");
    expect(wrapper.style.getPropertyValue("--sidebar-width")).toBe("92px");
    await expect.poll(() => Math.round(container.getBoundingClientRect().width)).toBe(92);
  });
});
