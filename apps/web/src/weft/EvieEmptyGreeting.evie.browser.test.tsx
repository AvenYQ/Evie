import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The draft route loads ChatView lazily; importing it keeps its transform out of the test timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import "~/index.css";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { fakeTimers, render } from "../../test/render";
import {
  __resetBootDuckHandoffForTests,
  markBootSceneSettled,
  recordActiveBootScene,
} from "./bootDuckCatalog";
import { EvieEmptyGreeting, ThemedEmptyPlaceholder } from "./EvieEmptyGreeting";

vi.mock("./useIsEvieTheme", () => ({ useIsEvieTheme: () => true }));

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

function resetHandoff() {
  __resetBootDuckHandoffForTests();
  return {
    [Symbol.dispose]() {
      __resetBootDuckHandoffForTests();
      vi.restoreAllMocks();
    },
  };
}

describe("EvieEmptyGreeting interactive robot layout, expressions, and draft centering", () => {
  it("renders the interactive Evie Visor robot to the left of the heading and keeps it on the left when narrow text wraps", async () => {
    using _handoff = resetHandoff();
    const container = document.createElement("div");
    container.style.width = "720px";
    await using screen = await render(<EvieEmptyGreeting target={null} />, {
      container,
      router: false,
    });

    const robotBox = screen.container.querySelector<HTMLElement>("[data-evie-empty-robot]")!;
    const robot = screen.container.querySelector<HTMLElement>("[data-evie-robot]")!;
    const heading = screen.container.querySelector<HTMLHeadingElement>("h1")!;
    const robotRect = robotBox.getBoundingClientRect();
    const headingRect = heading.getBoundingClientRect();
    const headingStyle = getComputedStyle(heading);

    expect(robot).not.toBeNull();
    expect(Math.round(robotRect.width)).toBe(80);
    expect(Math.round(robotRect.height)).toBe(80);
    expect(robotRect.right).toBeLessThanOrEqual(headingRect.left);
    expect(Math.abs(headingRect.left - robotRect.right - 12)).toBeLessThan(4);
    expect(parseFloat(headingStyle.fontSize)).toBe(22);
    expect(Number(headingStyle.fontWeight)).toBe(600);
    expect(
      Math.abs(robotRect.top + robotRect.height / 2 - (headingRect.top + headingRect.height / 2)),
    ).toBeLessThan(6);

    // Narrow viewport: heading wraps while the Evie robot remains 80px to its left.
    container.style.width = "240px";
    const narrowRobot = robotBox.getBoundingClientRect();
    const narrowHeading = heading.getBoundingClientRect();
    expect(Math.round(narrowRobot.width)).toBe(80);
    expect(narrowRobot.right).toBeLessThanOrEqual(narrowHeading.left);
    expect(narrowHeading.height).toBeGreaterThan(parseFloat(headingStyle.lineHeight) * 1.4);
  });

  it("plays its wake animation once, settles still, and cycles expressive eye & face reactions on click", async () => {
    using _clock = fakeTimers();
    using _handoff = resetHandoff();
    await using screen = await render(<EvieEmptyGreeting target={null} />, { router: false });
    const mascot = screen.container.querySelector<HTMLElement>("[data-evie-mascot]")!;
    const robot = mascot.querySelector<HTMLElement>("[data-evie-robot]")!;
    expect(mascot.dataset.evieState).toBe("playing");
    expect(robot.dataset.evieGesture).toBe("wake");

    // Wake settles cleanly without looping.
    vi.advanceTimersByTime(950);
    await vi.waitFor(() => {
      expect(mascot.dataset.evieState).toBe("settled");
    });
    expect(robot.dataset.evieGesture).toBe("none");

    // Clicking cycles playful eye + whole-face reactions: happy nod -> wink-hop -> curious tilt.
    robot.click();
    await vi.waitFor(() => {
      expect(robot.dataset.evieExpression).toBe("happy");
      expect(robot.dataset.evieGesture).toBe("nod");
    });

    vi.advanceTimersByTime(1400);
    robot.click();
    await vi.waitFor(() => {
      expect(robot.dataset.evieExpression).toBe("wink");
      expect(robot.dataset.evieGesture).toBe("wink-hop");
    });
  });

  it("stays settled still when landing immediately from the launch animation", async () => {
    using _handoff = resetHandoff();
    recordActiveBootScene("morning");
    markBootSceneSettled("morning");

    await using screen = await render(<EvieEmptyGreeting target={null} />, { router: false });
    const mascot = screen.container.querySelector<HTMLElement>("[data-evie-mascot]")!;
    const robot = mascot.querySelector<HTMLElement>("[data-evie-robot]")!;
    expect(mascot.dataset.evieScene).toBe("morning");
    expect(mascot.dataset.evieState).toBe("settled");
    expect(robot.dataset.evieGesture).toBe("none");
  });

  it("uses the same horizontal centered greeting in ThemedEmptyPlaceholder for empty non-draft threads", async () => {
    using _handoff = resetHandoff();
    const draftId = DraftId.make("non-draft-empty-target");
    const container = document.createElement("div");
    container.style.width = "720px";
    await using screen = await render(
      <ThemedEmptyPlaceholder target={draftId}>
        <p>fallback</p>
      </ThemedEmptyPlaceholder>,
      { container, router: false },
    );

    const robotBox = screen.container.querySelector<HTMLElement>("[data-evie-empty-robot]")!;
    const heading = screen.container.querySelector<HTMLHeadingElement>("h1")!;
    expect(robotBox.getBoundingClientRect().right).toBeLessThanOrEqual(
      heading.getBoundingClientRect().left,
    );
  });

  it("centers the Evie greeting + composer + meta stack vertically and prevents short-window top clipping", async () => {
    using _handoff = resetHandoff();
    using _environment = installFakeEnvironment([]);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const draftId = DraftId.make("draft-centered-evie-hero");
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);

    const container = document.createElement("div");
    container.style.width = "1024px";
    container.style.height = "720px";
    const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      container,
      router: false,
    });

    await expect.element(page.getByTestId("composer-editor")).toBeVisible();
    const overlay = document.querySelector<HTMLElement>('[data-chat-composer-overlay="true"]')!;
    const stack = overlay.querySelector<HTMLElement>('[data-chat-composer-stack="true"]')!;
    const greeting = stack.querySelector<HTMLElement>("[data-evie-greeting]")!;
    const composerHost = stack.querySelector<HTMLElement>('[data-slot="composer-host"]')!;
    expect(greeting).not.toBeNull();

    const overlayRect = overlay.getBoundingClientRect();
    const stackRect = stack.getBoundingClientRect();
    const greetingRect = greeting.getBoundingClientRect();
    const composerRect = composerHost.getBoundingClientRect();

    // Greeting sits ~36px above composer for calm breathing room.
    expect(Math.abs(composerRect.top - greetingRect.bottom - 36)).toBeLessThan(3);

    // Whole group (greeting + composer + meta row) is centered in the available pane.
    const overlayCenterY = overlayRect.top + overlayRect.height / 2;
    const stackCenterY = stackRect.top + stackRect.height / 2;
    expect(Math.abs(stackCenterY - overlayCenterY)).toBeLessThan(6);
    expect(stackRect.top).toBeGreaterThanOrEqual(overlayRect.top);
    expect(stackRect.bottom).toBeLessThanOrEqual(overlayRect.bottom);

    // Short window: safe centering falls back to start so the greeting is never clipped above top.
    container.style.height = "220px";
    const shortOverlayRect = overlay.getBoundingClientRect();
    const shortGreetingRect = greeting.getBoundingClientRect();
    expect(shortGreetingRect.top).toBeGreaterThanOrEqual(shortOverlayRect.top);
  });
});
