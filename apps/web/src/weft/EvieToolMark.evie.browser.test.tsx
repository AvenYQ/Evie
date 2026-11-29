import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";
import { EvieToolMark } from "./EvieToolMark";

const mark = (container: HTMLElement) =>
  container.querySelector<SVGSVGElement>("svg[data-evie-tool-mark]")!;

it("moves while live and visible, blinks once when the tool finishes, and stays still if mounted finished", async () => {
  await using screen = await render(<EvieToolMark className="size-4" live />);
  expect(mark(screen.container).dataset.evieToolMark).toBe("live");
  const moving = mark(screen.container).getAnimations({ subtree: true });
  expect(moving.length).toBeGreaterThan(0);
  // Off screen until the observer says otherwise: paused, not burning frames.
  mark(screen.container).style.setProperty("--visible-animation-state", "paused");
  expect(moving.every((animation) => animation.playState === "paused")).toBe(true);
  mark(screen.container).style.setProperty("--visible-animation-state", "running");
  expect(moving.every((animation) => animation.playState === "running")).toBe(true);

  await screen.rerender(<EvieToolMark className="size-4" live={false} />);
  expect(mark(screen.container).dataset.evieToolMark).toBe("settled");
  const blinks = mark(screen.container).getAnimations({ subtree: true });
  expect(blinks.length).toBeGreaterThan(0);
  expect(blinks.every((animation) => animation.effect?.getTiming().iterations === 1)).toBe(true);

  await using finished = await render(<EvieToolMark className="size-4" mood="think" />);
  expect(mark(finished.container).dataset.evieToolMark).toBe("");
  expect(mark(finished.container).getAnimations({ subtree: true })).toHaveLength(0);
});
