// @effect-diagnostics nodeBuiltinImport:off - Pure catalog key-order and completeness checks used by scripts/i18n-check.ts.
import * as NodeUtil from "node:util";

export interface CatalogOrderIssue {
  readonly file: string;
  readonly kind: "missing-keys" | "extra-keys" | "value-mismatch" | "order-drift";
  readonly detail: string;
}

export const compareCatalogAgainstSource = (input: {
  readonly file: string;
  readonly isDefaultLocale: boolean;
  readonly expectedSource: Readonly<Record<string, unknown>>;
  readonly actualCatalog: Readonly<Record<string, unknown>>;
}): ReadonlyArray<CatalogOrderIssue> => {
  const issues: CatalogOrderIssue[] = [];
  const expectedKeys = Object.keys(input.expectedSource);
  const actualKeys = Object.keys(input.actualCatalog);

  const missingKeys = expectedKeys.filter((key) => !Object.hasOwn(input.actualCatalog, key));
  if (missingKeys.length > 0) {
    issues.push({
      file: input.file,
      kind: "missing-keys",
      detail: `missing ${missingKeys.length} key(s), first: ${missingKeys[0]}`,
    });
  }

  const extraKeys = actualKeys.filter((key) => !Object.hasOwn(input.expectedSource, key));
  if (extraKeys.length > 0) {
    issues.push({
      file: input.file,
      kind: "extra-keys",
      detail: `contains ${extraKeys.length} stale key(s), first: ${extraKeys[0]}`,
    });
  }

  if (input.isDefaultLocale) {
    const mismatched = expectedKeys.filter(
      (key) =>
        Object.hasOwn(input.actualCatalog, key) &&
        !NodeUtil.isDeepStrictEqual(input.actualCatalog[key], input.expectedSource[key]),
    );
    if (mismatched.length > 0) {
      issues.push({
        file: input.file,
        kind: "value-mismatch",
        detail: `${mismatched.length} source string value(s) differ from AST scan, first: ${mismatched[0]}`,
      });
    }
  }

  if (missingKeys.length === 0 && extraKeys.length === 0) {
    let firstMismatchIndex = -1;
    let displacedCount = 0;
    for (let i = 0; i < expectedKeys.length; i++) {
      if (actualKeys[i] !== expectedKeys[i]) {
        if (firstMismatchIndex < 0) firstMismatchIndex = i;
        displacedCount += 1;
      }
    }
    if (firstMismatchIndex >= 0) {
      issues.push({
        file: input.file,
        kind: "order-drift",
        detail: `key order drifted from canonical gt generate order (${displacedCount} position(s) shifted; first at index ${firstMismatchIndex}: actual "${actualKeys[firstMismatchIndex]}", expected "${expectedKeys[firstMismatchIndex]}")`,
      });
    }
  }

  return issues;
};

export const reorderCatalogToMatchSource = (
  expectedSource: Readonly<Record<string, unknown>>,
  actualCatalog: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(expectedSource)) {
    ordered[key] = Object.hasOwn(actualCatalog, key) ? actualCatalog[key] : expectedSource[key];
  }
  return ordered;
};
