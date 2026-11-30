import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";

const theme = vi.hoisted(() => ({ evie: false }));
vi.mock("./useIsEvieTheme", () => ({ useIsEvieTheme: () => theme.evie }));

const { EvieActivityMark } = await import("./EvieActivityMark");

it("keeps other themes monochrome and gives only the Evie theme the animated duck", async () => {
  theme.evie = false;
  await using plain = await render(
    <div>
      <EvieActivityMark className="size-4" mood="think" live />
      <EvieActivityMark className="size-4" live />
    </div>,
  );
  expect(plain.container.querySelector("svg[data-evie-tool-mark]")).toBeNull();
  expect(plain.container.querySelector("svg.lucide-brain")).not.toBeNull();
  expect(plain.container.querySelector("svg[data-evie-wordmark]")).not.toBeNull();

  theme.evie = true;
  await using evie = await render(
    <div>
      <EvieActivityMark className="size-4" mood="think" live />
      <EvieActivityMark className="size-4" />
    </div>,
  );
  const ducks = evie.container.querySelectorAll<SVGSVGElement>("svg[data-evie-tool-mark]");
  expect(ducks).toHaveLength(2);
  expect(ducks[0]!.dataset.evieMood).toBe("think");
  expect(evie.container.querySelector("svg.lucide-brain")).toBeNull();
});
