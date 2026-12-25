import { EnvironmentTheme } from "@t3tools/contracts/server";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import bundledThemesJson from "./evieBundledThemes.generated.json" with { type: "json" };

const decodeBundledThemes = Schema.decodeUnknownSync(Schema.Array(EnvironmentTheme));

/**
 * Custom Evie themes compiled from `weft/themes/*` and bundled inside the server package so
 * fresh installs on any machine ship with every theme ready to use without manual file copying.
 */
export const EVIE_BUNDLED_THEMES: ReadonlyArray<EnvironmentTheme> =
  decodeBundledThemes(bundledThemesJson);

export class EvieBundledThemes extends Context.Service<
  EvieBundledThemes,
  ReadonlyArray<EnvironmentTheme>
>()("t3/product/evieBundledThemes") {}

export const EvieBundledThemesLive = Layer.succeed(EvieBundledThemes, EVIE_BUNDLED_THEMES);

/**
 * Combines bundled Evie themes with user-published themes from `~/.evie/userdata/themes/`.
 * Published files with the same id override bundled defaults so local theme editing still works.
 */
export function mergeBundledEnvironmentThemes(
  bundled: ReadonlyArray<EnvironmentTheme>,
  published: ReadonlyArray<EnvironmentTheme>,
): ReadonlyArray<EnvironmentTheme> {
  if (bundled.length === 0) return published;
  const byId = new Map<string, EnvironmentTheme>();
  for (const theme of bundled) {
    byId.set(theme.id, theme);
  }
  for (const theme of published) {
    byId.set(theme.id, theme);
  }
  return [...byId.values()].toSorted((a, b) => a.id.localeCompare(b.id));
}
