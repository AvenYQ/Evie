import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";

const theme = vi.hoisted(() => ({ evie: false }));
vi.mock("./useIsEvieTheme", () => ({ useIsEvieTheme: () => theme.evie }));

const { EvieActivityMark } = await import("./EvieActivityMark");

it("shows crisp dot-matrix signals while live globally, keeps non-Evie themes monochrome at rest, and uses EvieToolMark in the Evie theme", async () => {
  theme.evie = false;
  await using plainLive = await render(
    <div>
      <EvieActivityMark className="size-4" mood="think" live />
      <EvieActivityMark className="size-4" live />
    </div>,
  );
  const liveSignals = plainLive.container.querySelectorAll<SVGSVGElement>(
    "svg[data-evie-dot-matrix='live']",
  );
  expect(liveSignals).toHaveLength(2);
  expect(liveSignals[0]!.dataset.evieDotPattern).toBe("think");
  expect(liveSignals[1]!.dataset.evieDotPattern).toBe("work");

  await using plainRest = await render(
    <div>
      <EvieActivityMark className="size-4" mood="think" />
      <EvieActivityMark className="size-4" />
    </div>,
  );
  expect(plainRest.container.querySelector("svg[data-evie-tool-mark]")).toBeNull();
  expect(plainRest.container.querySelector("svg.lucide-brain")).not.toBeNull();
  expect(plainRest.container.querySelector("svg[data-evie-wordmark]")).not.toBeNull();

  theme.evie = true;
  await using evie = await render(
    <div>
      <EvieActivityMark className="size-4" mood="think" live />
      <EvieActivityMark className="size-4" />
    </div>,
  );
  const marks = evie.container.querySelectorAll<SVGSVGElement>("svg[data-evie-tool-mark]");
  expect(marks).toHaveLength(2);
  expect(marks[0]!.dataset.evieMood).toBe("think");
  expect(evie.container.querySelector("svg.lucide-brain")).toBeNull();
});
