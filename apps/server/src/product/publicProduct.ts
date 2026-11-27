// Adapted from Up.computer (MIT).
import { EVIE_PRODUCT_FLAGS } from "@t3tools/shared/productFlags";
import { composeExperimentalServerFeatures } from "./ServerProduct.ts";

export const PUBLIC_SERVER_PRODUCT = composeExperimentalServerFeatures([], {
  flags: EVIE_PRODUCT_FLAGS,
});
