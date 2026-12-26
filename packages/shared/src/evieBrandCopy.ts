import { EVIE_PRODUCT_NAME } from "./evieIdentity.ts";

/**
 * Normalize upstream user-visible "T3 Code" / standalone "T3" app brand mentions to Evie
 * while keeping external services (`T3 Connect`, `T3 Chat`), URLs (`t3.codes`), and technical
 * CLI/package tokens intact.
 */
export function brandEvieUiText(text: string): string {
  if (!text.includes("T3")) return text;
  let next = text
    .replace(/\bT3\s*Code\b/g, EVIE_PRODUCT_NAME)
    .replace(/\bT3\s+Tools\b/g, EVIE_PRODUCT_NAME)
    .replace(/\bT3CODE_HOME\b/g, "EVIE_HOME")
    .replace(
      /(?<![@/.a-zA-Z0-9_-])T3(?!\s*(?:Connect\b|Chat\b)|[a-zA-Z0-9_.])/g,
      EVIE_PRODUCT_NAME,
    );

  // Fix English indefinite article when "a T3 ..." became "a Evie ...".
  next = next.replace(/\ba Evie\b/g, "an Evie").replace(/\bA Evie\b/g, "An Evie");
  return next;
}

function brandCatalogValue(value: unknown): unknown {
  if (typeof value === "string") return brandEvieUiText(value);
  if (Array.isArray(value)) {
    // GT placeholder node: ["varName"] — keep variable identifier untouched.
    if (value.length === 1 && typeof value[0] === "string") {
      return value;
    }
    // GT ICU branch node: ["varName", "plural" | "select" | "selectordinal", { caseKey: branch }]
    if (
      value.length >= 3 &&
      typeof value[0] === "string" &&
      (value[1] === "plural" || value[1] === "select" || value[1] === "selectordinal") &&
      typeof value[2] === "object" &&
      value[2] !== null &&
      !Array.isArray(value[2])
    ) {
      const branches = value[2] as Record<string, unknown>;
      const nextBranches: Record<string, unknown> = {};
      for (const [caseKey, branchVal] of Object.entries(branches)) {
        nextBranches[caseKey] = brandCatalogValue(branchVal);
      }
      return [value[0], value[1], nextBranches, ...value.slice(3)];
    }
    return value.map(brandCatalogValue);
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = brandCatalogValue(v);
    }
    return out;
  }
  return value;
}

export function brandEvieTranslationCatalog<T>(catalog: T): T {
  return brandCatalogValue(catalog) as T;
}
