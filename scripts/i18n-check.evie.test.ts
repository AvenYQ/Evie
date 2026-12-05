import { assert, describe, it } from "@effect/vitest";

import {
  compareCatalogAgainstSource,
  reorderCatalogToMatchSource,
} from "./lib/i18n-catalog-order.ts";

describe("i18n-catalog-order (RFP-06)", () => {
  it("passes when keys, values, and insertion order match canonical gt generate output", () => {
    const source = {
      a111: "Bots",
      b222: "Collapse all groups",
      c333: "Expand all groups",
    };
    const zh = {
      a111: "Bots",
      b222: "折叠全部分组",
      c333: "展开全部分组",
    };
    assert.deepStrictEqual(
      compareCatalogAgainstSource({
        file: "apps/web/src/i18n/translations/en.json",
        isDefaultLocale: true,
        expectedSource: source,
        actualCatalog: { ...source },
      }),
      [],
    );
    assert.deepStrictEqual(
      compareCatalogAgainstSource({
        file: "apps/web/src/i18n/translations/zh.json",
        isDefaultLocale: false,
        expectedSource: source,
        actualCatalog: zh,
      }),
      [],
    );
  });

  it("detects key-order drift that node:util.isDeepStrictEqual ignores and reorders deterministically", () => {
    const expectedSource = {
      "77a5a402f217da4b": "Permissions",
      "1e4727e565b8d038": "Sidebar group",
      "97da335a130dee34": "Creating workspace…",
    };
    const driftedLocale = {
      "77a5a402f217da4b": "权限",
      "97da335a130dee34": "正在创建工作区…",
      "1e4727e565b8d038": "侧栏分组",
    };

    const issues = compareCatalogAgainstSource({
      file: "apps/web/src/i18n/translations/zh.json",
      isDefaultLocale: false,
      expectedSource,
      actualCatalog: driftedLocale,
    });
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0]?.kind, "order-drift");

    const normalized = reorderCatalogToMatchSource(expectedSource, driftedLocale);
    assert.deepStrictEqual(Object.keys(normalized), Object.keys(expectedSource));
    assert.strictEqual(normalized["97da335a130dee34"], "正在创建工作区…");
    assert.deepStrictEqual(
      compareCatalogAgainstSource({
        file: "apps/web/src/i18n/translations/zh.json",
        isDefaultLocale: false,
        expectedSource,
        actualCatalog: normalized,
      }),
      [],
    );
  });

  it("reports missing keys, extra keys, and source value mismatches", () => {
    const issues = compareCatalogAgainstSource({
      file: "apps/web/src/i18n/translations/en.json",
      isDefaultLocale: true,
      expectedSource: { k1: "Hello", k2: "World" },
      actualCatalog: { k1: "Changed", k3: "Stale" },
    });
    assert.deepStrictEqual(
      issues.map((item) => item.kind),
      ["missing-keys", "extra-keys", "value-mismatch"],
    );
  });
});
