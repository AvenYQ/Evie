/**
 * Unit-test stand-in for `src/product/productEntry.ts` with upstream defaults.
 * Adapted from Up.computer (`apps/web/test/coreProductEntry.ts`, MIT License, krl-gr/upcomputer).
 */
import { composeExperimentalWebFeatures } from "../src/product/WebProduct";

/**
 * Stands in for `src/product/productEntry.ts` in unit tests (see
 * vite.config.ts): core alone with upstream's flags, so upstream's tests see
 * upstream behaviour. Tests for hidden features mock `product/productEntry`.
 */
export const WEB_PRODUCT = composeExperimentalWebFeatures([]);
