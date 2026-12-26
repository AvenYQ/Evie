import { describe, expect, it, vi } from "vite-plus/test";

import { fakeTimers, render } from "../../test/render";
import { EvieRobot } from "./EvieRobot";

describe("EvieRobot interactive eyes and whole-face hardware parallax", () => {
  it("tracks nearby pointer movement across chassis tilt, visor shift, and eyes, then rests at 0 when pointer leaves", async () => {
    const container = document.createElement("div");
    container.style.padding = "120px";
    await using screen = await render(<EvieRobot size={80} interactive />, {
      container,
      router: false,
    });

    const robot = screen.container.querySelector<HTMLElement>("[data-evie-robot]")!;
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

  it("cycles playful expressions on click, startles on rapid 3-poke, and shifts to attentive when typing", async () => {
    using _clock = fakeTimers();
    await using screen = await render(<EvieRobot size={80} interactive typing={false} />, {
      router: false,
    });
    const robot = screen.container.querySelector<HTMLElement>("[data-evie-robot]")!;
    expect(robot.dataset.evieExpression).toBe("calm");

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

    // Typing shifts gaze to attentive.
    await screen.rerender(<EvieRobot size={80} interactive typing />);
    expect(robot.dataset.evieExpression).toBe("attentive");
    expect(robot.dataset.evieTyping).toBe("true");
  });
});
