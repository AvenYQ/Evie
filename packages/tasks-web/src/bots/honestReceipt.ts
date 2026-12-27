export type HonestReceiptGlyph = "?" | "✓" | "!";

export interface HonestReceiptEvent {
  readonly kind: "check_passed" | "check_failed" | "tool_failed" | "run_failed" | "run_completed";
  readonly detail?: string | undefined;
}

export interface HonestReceiptSummary {
  readonly glyph: HonestReceiptGlyph;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly recoveredAfterFailure: boolean;
  readonly labelZh: string;
  readonly labelEn: string;
}

/**
 * Monotonic honest-receipt calculator (`?` unverified, `✓` clean pass, `!` any failure).
 * Prior failures are never erased on retry so humans always see degraded runs.
 */
export function computeHonestReceipt(
  events: ReadonlyArray<HonestReceiptEvent>,
): HonestReceiptSummary {
  let passedCount = 0;
  let failedCount = 0;
  let sawFailureBeforePass = false;

  for (const event of events) {
    if (
      event.kind === "check_failed" ||
      event.kind === "tool_failed" ||
      event.kind === "run_failed"
    ) {
      failedCount += 1;
    } else if (event.kind === "check_passed" || event.kind === "run_completed") {
      passedCount += 1;
      if (failedCount > 0) {
        sawFailureBeforePass = true;
      }
    }
  }

  if (failedCount > 0) {
    return {
      glyph: "!",
      passedCount,
      failedCount,
      recoveredAfterFailure: sawFailureBeforePass,
      labelZh: sawFailureBeforePass
        ? `重试后通过（曾失败 ${failedCount} 次）`
        : `执行含 ${failedCount} 次失败`,
      labelEn: sawFailureBeforePass
        ? `Passed after retry (${failedCount} prior failure${failedCount === 1 ? "" : "s"})`
        : `${failedCount} failure${failedCount === 1 ? "" : "s"} recorded`,
    };
  }

  if (passedCount > 0) {
    return {
      glyph: "✓",
      passedCount,
      failedCount: 0,
      recoveredAfterFailure: false,
      labelZh: `已验证通过 (${passedCount})`,
      labelEn: `Verified clean (${passedCount})`,
    };
  }

  return {
    glyph: "?",
    passedCount: 0,
    failedCount: 0,
    recoveredAfterFailure: false,
    labelZh: "待验证",
    labelEn: "Unverified",
  };
}

export type DeliveryArtifactKind = "html" | "image" | "doc" | "code";

export interface DeliveryArtifactItem {
  readonly label: string;
  readonly path: string;
  readonly kind: DeliveryArtifactKind;
}

export interface ParsedDeliveryReceipt {
  readonly artifacts: ReadonlyArray<DeliveryArtifactItem>;
  readonly verifiedItems: ReadonlyArray<string>;
  readonly unverifiedItems: ReadonlyArray<string>;
  readonly skippedItems: ReadonlyArray<string>;
  readonly hasTape: boolean;
}

const DELIVERABLE_EXT_KIND: Readonly<Record<string, DeliveryArtifactKind>> = {
  html: "html",
  htm: "html",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  svg: "image",
  pdf: "doc",
  pptx: "doc",
  ppt: "doc",
  docx: "doc",
  doc: "doc",
  xlsx: "doc",
  csv: "doc",
  md: "doc",
  markdown: "doc",
  txt: "doc",
  ts: "code",
  tsx: "code",
  js: "code",
  jsx: "code",
  py: "code",
  sh: "code",
  json: "code",
  css: "code",
  sql: "code",
};

const MAX_RECEIPT_ARTIFACTS = 8;
const MAX_RECEIPT_NOTES = 6;

function artifactKindForPath(filePath: string): DeliveryArtifactKind | null {
  const clean = filePath.replace(/[?#].*$/u, "").replace(/:\d+(?::\d+)?$/u, "");
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = clean.slice(dot + 1).toLowerCase();
  return DELIVERABLE_EXT_KIND[ext] ?? null;
}

function normalizeLocalArtifactPath(raw: string): string | null {
  let trimmed = raw.trim().replace(/^<|>$/gu, "").trim();
  if (!trimmed) return null;
  if (/^(?:https?|mailto|data|javascript|t3-thread):/iu.test(trimmed)) return null;
  if (trimmed.startsWith("file://")) {
    try {
      trimmed = decodeURIComponent(trimmed.slice("file://".length));
    } catch {
      trimmed = trimmed.slice("file://".length);
    }
  }
  trimmed = trimmed.replace(/[),.;:]+$/u, "");
  if (!trimmed || trimmed.includes("\n")) return null;
  if (
    !trimmed.includes("/") &&
    !/^[A-Za-z0-9._\u4e00-\u9fff-]+\.[A-Za-z0-9]{1,8}$/u.test(trimmed)
  ) {
    return null;
  }
  return artifactKindForPath(trimmed) !== null ? trimmed : null;
}

function basenameLabel(filePath: string, fallback?: string): string {
  const cleanFallback = fallback?.trim();
  if (
    cleanFallback &&
    cleanFallback.length <= 48 &&
    !cleanFallback.includes("/") &&
    !/^https?:/iu.test(cleanFallback)
  ) {
    return cleanFallback;
  }
  const clean = filePath.replace(/:\d+(?::\d+)?$/u, "");
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

function cleanReceiptLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/u, "")
    .replace(/\*\*(.+?)\*\*/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .trim();
}

function classifyReceiptHeading(line: string): "verified" | "unverified" | "skipped" | null {
  const normalized = line
    .replace(/^[#>*\-\s]+/u, "")
    .replace(/\*\*/gu, "")
    .replace(/^(?:(?:\d+|[一二三四五六七八九十]+)\s*[.、)）:：]\s*)+/u, "")
    .trim();
  if (!normalized || normalized.length > 80) return null;
  if (
    /^(?:未核实|假设项|假设与未核实|待核实|待确认|已知瑕疵|风险与假设|unverified|assumptions?|caveats?)/iu.test(
      normalized,
    )
  ) {
    return "unverified";
  }
  if (/^(?:跳过项|跳过|未执行|未检查|skipped|not\s+run|omitted)/iu.test(normalized)) {
    return "skipped";
  }
  if (
    /^(?:已验证|核验结果|核验通过|验证结果|实跑验证|verified|checks?\s+passed|validation)/iu.test(
      normalized,
    )
  ) {
    return "verified";
  }
  return null;
}

/**
 * Extracts structured "Show You the Tape" delivery evidence from Bot markdown output:
 * clickable deliverable file paths, verified checks, unverified assumptions, and skipped items.
 */
export function parseDeliveryReceipt(markdown: string): ParsedDeliveryReceipt {
  const source = markdown.trim();
  if (!source) {
    return {
      artifacts: [],
      verifiedItems: [],
      unverifiedItems: [],
      skippedItems: [],
      hasTape: false,
    };
  }

  const artifacts: DeliveryArtifactItem[] = [];
  const seenPaths = new Set<string>();
  const addArtifact = (rawPath: string, rawLabel?: string) => {
    if (artifacts.length >= MAX_RECEIPT_ARTIFACTS) return;
    const normalized = normalizeLocalArtifactPath(rawPath);
    if (!normalized || seenPaths.has(normalized)) return;
    const kind = artifactKindForPath(normalized);
    if (!kind) return;
    seenPaths.add(normalized);
    artifacts.push({
      path: normalized,
      label: basenameLabel(normalized, rawLabel),
      kind,
    });
  };

  // Strip fenced code blocks before scanning prose links & section lists.
  const withoutCodeFences = source.replace(/```[\s\S]*?```/gu, "");

  for (const match of withoutCodeFences.matchAll(/!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
    addArtifact(match[2] ?? "", match[1]);
  }
  for (const match of withoutCodeFences.matchAll(/`([^`\n]{3,220})`/gu)) {
    const candidate = (match[1] ?? "").trim();
    if (!candidate.includes(" ") || candidate.startsWith("/") || candidate.startsWith("~/")) {
      addArtifact(candidate);
    }
  }

  const verifiedItems: string[] = [];
  const unverifiedItems: string[] = [];
  const skippedItems: string[] = [];
  const pushUnique = (target: string[], value: string) => {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length < 3 || target.length >= MAX_RECEIPT_NOTES) return;
    if (/^(?:无|none|n\/a|暂无|无跳过项|无未核实项)\.?$/iu.test(trimmed)) return;
    if (!target.includes(trimmed)) target.push(trimmed);
  };

  let activeSection: "verified" | "unverified" | "skipped" | null = null;
  for (const rawLine of withoutCodeFences.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      activeSection = null;
      continue;
    }

    // Inline labeled bullet like "- 未核实项：未测 Windows 路径" or "**Skipped**: live push"
    const inlineMatch =
      /^(?:[-*+•]\s*)?(?:\*\*)?(未核实(?:项|假设)?|假设项|待核实|待确认|已知(?:瑕疵|限制)|跳过(?:项|及原因)?|未执行|已验证(?:项)?|核验(?:通过|结果)|unverified|assumptions?|skipped|verified)(?:\*\*)?\s*[:：]\s*(.+)$/iu.exec(
        trimmed,
      );
    if (inlineMatch) {
      const tag = inlineMatch[1] ?? "";
      const body = cleanReceiptLine(inlineMatch[2] ?? "");
      if (/未核实|假设|待核实|待确认|瑕疵|限制|unverified|assumption/iu.test(tag)) {
        pushUnique(unverifiedItems, body);
        activeSection = "unverified";
      } else if (/跳过|未执行|skipped/iu.test(tag)) {
        pushUnique(skippedItems, body);
        activeSection = "skipped";
      } else {
        pushUnique(verifiedItems, body);
        activeSection = "verified";
      }
      continue;
    }

    // Markdown heading or bold subheading switching active section
    if (/^#{1,6}\s+/u.test(trimmed) || /^\*\*[^*]+\*\*:?$/u.test(trimmed)) {
      activeSection = classifyReceiptHeading(trimmed);
      continue;
    }

    if (activeSection !== null && /^(?:[-*+•]|\d+[.)])\s+/u.test(trimmed)) {
      const cleaned = cleanReceiptLine(trimmed);
      if (activeSection === "verified") pushUnique(verifiedItems, cleaned);
      else if (activeSection === "unverified") pushUnique(unverifiedItems, cleaned);
      else pushUnique(skippedItems, cleaned);
    }
  }

  return {
    artifacts,
    verifiedItems,
    unverifiedItems,
    skippedItems,
    hasTape:
      artifacts.length > 0 ||
      verifiedItems.length > 0 ||
      unverifiedItems.length > 0 ||
      skippedItems.length > 0,
  };
}
