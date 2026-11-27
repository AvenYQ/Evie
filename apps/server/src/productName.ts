import { EVIE_PRODUCT_NAME } from "@t3tools/shared/evieIdentity";

declare const __WEFT_APP_NAME__: string | undefined;

export const productName =
  (typeof __WEFT_APP_NAME__ === "undefined" ? "" : __WEFT_APP_NAME__) || EVIE_PRODUCT_NAME;
