// Adapted from Up.computer (MIT).
import { EVIE_PRODUCT_FLAGS } from "@t3tools/shared/productFlags";
import { TASKS_SERVER_FEATURE } from "@t3tools/tasks-server/feature";
import { EVIE_ASSIST_SERVER_FEATURE } from "../weft/evieAssistFeature.ts";
import { composeExperimentalServerFeatures } from "./ServerProduct.ts";

export const PUBLIC_SERVER_PRODUCT = composeExperimentalServerFeatures(
  [TASKS_SERVER_FEATURE, EVIE_ASSIST_SERVER_FEATURE],
  {
    flags: EVIE_PRODUCT_FLAGS,
  },
);
