/**
 * Build-time web extension API for Evie product features. Features
 * define themselves with `defineExperimentalWebFeature`; the build's
 * `product/productEntry.ts` composes them.
 * Adapted from Up.computer (`apps/web/src/extensionApi.ts`, MIT License, krl-gr/upcomputer).
 */
export * from "./product/FeatureRpc";
export * from "./product/WebFeature";
export * from "./product/WebProduct";
export { WorkspacePageHeader } from "./components/WorkspacePageHeader";
export {
  EVIE_PRODUCT_FLAGS,
  EVIE_PRODUCT_SURFACES,
  UPSTREAM_PRODUCT_FLAGS,
  UPSTREAM_PRODUCT_SURFACES,
  type ProductFlags,
  type ProductSurfaces,
} from "@t3tools/shared/productFlags";
