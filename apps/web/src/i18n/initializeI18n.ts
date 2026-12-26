import { brandEvieTranslationCatalog } from "@t3tools/shared/evieBrandCopy";
import { initializeGT } from "gt-react";

import { loadOptionalChunk } from "../lib/chunkReloadGuard";
import { SUPPORTED_LOCALES } from "./locales";

// Synthetic source locale keeps English ("en") flowing through loadTranslations so Evie brand copy
// applies uniformly across every locale without modifying upstream source strings or GT hashes.
const SOURCE_LOCALE = "en-x-source";

async function loadTranslations(locale: string): Promise<unknown> {
  if (locale === SOURCE_LOCALE) return {};
  const module: { default: unknown } = await loadOptionalChunk(
    () => import(`./translations/${locale}.json`),
  );
  return brandEvieTranslationCatalog(module.default);
}

initializeGT({
  defaultLocale: SOURCE_LOCALE,
  locales: [SOURCE_LOCALE, ...SUPPORTED_LOCALES],
  loadTranslations,
});
