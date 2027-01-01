import { describe, expect, it, vi } from "vite-plus/test";

import { fakeTimers, render } from "../../test/render";
import { EvieRobot } from "./EvieRobot";

describe("EvieRobot backed by shared Bloub dot-matrix avatar engine", () => {
  it("tracks nearby pointer movement, mounts the bloub-matrix engine, and resets when pointer leaves", async () => {
    const container = document.createElement("div");
    container.style.padding = "120px";
    await using screen = await render(<EvieRobot size={80} interactive />, {
      container,
      router: false,
    });

    const robot = screen.container.querySelector<HTMLElement>("[data-evie-robot]")!;
    expect(robot.dataset.evieEngine).toBe("bloub-matrix");
    const botAvatar = robot.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
    expect(botAvatar.dataset.avatarEngine).toBe("bloub-matrix");
    expect(botAvatar.dataset.avatarIcon).toBe("squircle");

    const rect = robot.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    // Move pointer to the right & below the robot within proximity radius.
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: cx + 70, clientY: cy + 45 }));
    await vi.waitFor(() => {
      expect(robot.dataset.evieTracking).toBe("true");
    });
    expect(parseFloat(robot.style.getPropertyValue("--ev-eye-x"))).toBeGreaterThan(1);
    expect(parseFloat(robot.style.getPropertyValue("--ev-eye-y"))).toBeGreaterThan(0.5);
    expect(parseFloat(robot.style.getPropertyValue("--ev-tilt-y"))).toBeGreaterThan(1);
    expect(parseFloat(robot.style.getPropertyValue("--ev-visor-x"))).toBeGreaterThan(0.3);

    // Move pointer far away -> resets cleanly to 0 and stops tracking.
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: cx + 900, clientY: cy + 900 }));
    await vi.waitFor(() => {
      expect(robot.dataset.evieTracking).toBeUndefined();
    });
    expect(robot.style.getPropertyValue("--ev-eye-x")).toBe("0px");
    expect(robot.style.getPropertyValue("--ev-tilt-y")).toBe("0deg");
  });

  it("cycles playful expressions on click, startles on rapid 3-poke, and forwards all 6 agent states", async () => {
    using _clock = fakeTimers();
    await using screen = await render(<EvieRobot size={36} interactive typing={false} />, {
      router: false,
    });
    const robot = screen.container.querySelector<HTMLElement>("[data-evie-robot]")!;
    expect(robot.dataset.evieExpression).toBe("calm");
    expect(robot.dataset.evieState).toBe("idle");

    // Rapid 3 clicks trigger surprised startle reaction.
    robot.click();
    robot.click();
    robot.click();
    await vi.waitFor(() => {
      expect(robot.dataset.evieExpression).toBe("surprised");
      expect(robot.dataset.evieGesture).toBe("startle");
    });

    vi.advanceTimersByTime(1500);
    await vi.waitFor(() => {
      expect(robot.dataset.evieExpression).toBe("calm");
    });

    // Typing shifts gaze to attentive/waiting.
    await screen.rerender(<EvieRobot size={36} interactive typing />);
    expect(robot.dataset.evieExpression).toBe("attentive");
    expect(robot.dataset.evieTyping).toBe("true");
    expect(robot.dataset.evieState).toBe("waiting");

    // Explicit agent lifecycle states forward directly to BotAvatar.
    for (const state of ["thinking", "working", "waiting", "done", "blocked", "idle"] as const) {
      await screen.rerender(<EvieRobot size={36} state={state} />);
      expect(robot.dataset.evieState).toBe(state);
      const inner = robot.querySelector<HTMLElement>("[data-evie-bot-avatar]")!;
      expect(inner.dataset.avatarState).toBe(state);
    }
  });
});
