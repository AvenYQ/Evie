/**
 * Web product entry point for Evie.
 * Adapted from Up.computer (`apps/web/src/product/productEntry.ts`, MIT License, krl-gr/upcomputer).
 */
import { EVIE_PRODUCT_FLAGS, EVIE_PRODUCT_SURFACES } from "@t3tools/shared/productFlags";

import { composeExperimentalWebFeatures } from "./WebProduct";

/**
 * The web product this build ships: core plus its web features, configured with
 * Evie's product flags and replaceable UI surfaces. Unit tests swap this module
 * for `test/coreProductEntry.ts` so upstream tests see upstream defaults.
 */
export const WEB_PRODUCT = composeExperimentalWebFeatures([], {
  flags: EVIE_PRODUCT_FLAGS,
  surfaces: EVIE_PRODUCT_SURFACES,
});
