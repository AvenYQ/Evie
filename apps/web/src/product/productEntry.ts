/**
 * Web product entry point for Evie.
 * Adapted from Up.computer (`apps/web/src/product/productEntry.ts`, MIT License, krl-gr/upcomputer).
 */
import { EVIE_PRODUCT_FLAGS, EVIE_PRODUCT_SURFACES } from "@t3tools/shared/productFlags";
import { TASKS_WEB_FEATURE } from "@t3tools/tasks-web/feature";

import { EVIE_ASSIST_WEB_FEATURE } from "../weft/evieAssistFeature";
import { EVIE_WORKSPACE_WEB_FEATURE } from "../weft/workspaceOverviewFeature";
import { composeExperimentalWebFeatures } from "./WebProduct";

/**
 * The web product this build ships: core plus its web features, configured with
 * Evie's product flags and replaceable UI surfaces. Unit tests swap this module
 * for `test/coreProductEntry.ts` so upstream tests see upstream defaults.
 */
export const WEB_PRODUCT = composeExperimentalWebFeatures(
  [EVIE_WORKSPACE_WEB_FEATURE, TASKS_WEB_FEATURE, EVIE_ASSIST_WEB_FEATURE],
  {
    flags: EVIE_PRODUCT_FLAGS,
    surfaces: EVIE_PRODUCT_SURFACES,
  },
);
