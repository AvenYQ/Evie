import type {
  EvieSmartCapsuleCandidate,
  EvieSmartCapsuleCandidateKind,
  EvieSmartCapsuleResult,
} from "@t3tools/shared/evieAssistContracts";
import { resolveWeftMessages, type WeftMessages } from "./i18n";

export type SmartActionKind =
  | "open-url"
  | "open-doc"
  | "open-diff"
  | "open-file"
  | "reply-choice"
  | "fill-prompt";

export interface SmartCapsuleAction {
  readonly id: string;
  readonly kind: SmartActionKind;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly primary?: boolean | undefined;
  readonly recommended?: boolean | undefined;
  readonly payload: string;
}

export interface SmartCapsuleBrief {
  readonly sourceId: string;
  readonly summary: string | null;
  readonly actions: ReadonlyArray<SmartCapsuleAction>;
  readonly refinedByModel?: boolean | undefined;
}

export interface SmartCapsuleCandidateEntry {
  readonly id: string;
  readonly kind: EvieSmartCapsuleCandidateKind;
  readonly label: string;
  readonly target: string;
  readonly payload: string;
}

const LOCAL_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/i;
const URL_RE = /https?:\/\/[^\s`"'<>()（）[\]【】]+/g;
const MD_FILE_LINK_RE = /(?<!!)\[([^\]\n]{1,80})\]\(((?:file:\/\/\/|\/)[^)\s]+)\)/g;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|ico|avif)(?:$|\?)/i;
const DOC_EXT_RE = /\.(?:md|markdown|pdf|docx?|pptx?|xlsx?|csv|html?|txt)$/i;
const TRAILING_PUNCT_RE = /[.,;:!?。，；：！？、'"`]+$/;

function cleanUrl(raw: string): string {
  return raw.replace(TRAILING_PUNCT_RE, "");
}

function parseSafeHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(cleanUrl(raw));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
}

function isLocalPreviewUrl(url: URL): boolean {
  return LOCAL_HOST_RE.test(url.hostname);
}

function formatExternalUrlLabel(url: URL, msg: WeftMessages): string {
  const prMatch = /^\/[^/]+\/[^/]+\/pull\/(\d+)/.exec(url.pathname);
  if (url.hostname === "github.com" && prMatch?.[1]) {
    return msg.dockActionOpenPr(prMatch[1]);
  }
  const releaseMatch = /^\/[^/]+\/[^/]+\/releases\/tag\/([^/]+)/.exec(url.pathname);
  if (url.hostname === "github.com" && releaseMatch?.[1]) {
    return msg.dockActionOpenRelease;
  }
  const host = url.hostname.replace(/^www\./i, "");
  return msg.dockActionOpenTarget(host);
}

function stripMarkdownNoise(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/\*\*|__|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractConciseSummary(markdown: string): string | null {
  const blocks = markdown
    .replace(/```[\s\S]*?```/g, "\n")
    .split(/\n{2,}/)
    .map((block) => stripMarkdownNoise(block))
    .filter((block) => block.length >= 12);

  for (const block of blocks) {
    if (/^(?:好的|收到|明白|ok|sure|got it)[，。！!.\s]*$/i.test(block)) continue;
    return block.length > 96 ? `${block.slice(0, 95).trimEnd()}…` : block;
  }
  return null;
}

function basenameOf(filePath: string): string {
  const withoutFragment = filePath.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/:\d+(?::\d+)?$/, "");
  const trimmed = withoutFragment.replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

function normalizeFileLinkTarget(rawHref: string): string | null {
  let target = rawHref.trim();
  if (target.startsWith("file://")) {
    try {
      target = decodeURIComponent(new URL(target).pathname);
    } catch {
      target = target.replace(/^file:\/\//, "");
    }
  }
  target = target.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/:\d+(?::\d+)?$/, "");
  if (!target || target.includes("\0")) return null;
  if (target.includes("/.system_generated/")) return null;
  return target;
}

interface ExtractedDocLink {
  readonly path: string;
  readonly displayName: string;
  readonly isDoc: boolean;
}

function extractDocumentLinks(
  markdown: string,
  changedFiles: ReadonlyArray<string>,
): ReadonlyArray<ExtractedDocLink> {
  const byPath = new Map<string, ExtractedDocLink>();

  for (const match of markdown.matchAll(MD_FILE_LINK_RE)) {
    const rawHref = match[2];
    if (!rawHref) continue;
    const normalized = normalizeFileLinkTarget(rawHref);
    if (!normalized || byPath.has(normalized)) continue;
    const base = basenameOf(normalized);
    if (!base) continue;
    byPath.set(normalized, { path: normalized, displayName: base, isDoc: DOC_EXT_RE.test(base) });
  }

  for (const rawFile of changedFiles) {
    const normalized = normalizeFileLinkTarget(rawFile);
    if (!normalized || byPath.has(normalized)) continue;
    const base = basenameOf(normalized);
    if (!base || !DOC_EXT_RE.test(base)) continue;
    byPath.set(normalized, { path: normalized, displayName: base, isDoc: true });
  }

  const all = [...byPath.values()];
  return [...all.filter((item) => item.isDoc), ...all.filter((item) => !item.isDoc)];
}

interface ExtractedOption {
  readonly key: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly prompt: string;
}

function extractExplicitChoices(
  markdown: string,
  msg: WeftMessages,
): ReadonlyArray<ExtractedOption> {
  const found = new Map<string, ExtractedOption>();
  const patterns: ReadonlyArray<{
    readonly regex: RegExp;
    readonly format: (token: string) => { readonly label: string; readonly prompt: string };
  }> = [
    {
      regex:
        /(?:^|[\s*（(【「“]|选\s*)\*{0,2}(方案\s*[A-D1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)]|[：:]\s*([^\n。；，]{2,26}))?/gm,
      format: (token) => {
        const clean = token.replace(/\s+/g, " ").trim();
        return {
          label: msg.dockActionChooseToken(clean),
          prompt: msg.dockActionChoosePrompt(clean),
        };
      },
    },
    {
      regex:
        /(?:^|[\s*（(【「“]|选\s*)\*{0,2}(包\s*[1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)]|[：:]\s*([^\n。；，]{2,26}))?/gm,
      format: (token) => {
        const clean = token.replace(/\s+/g, " ").trim();
        const label = msg.dockActionPackToken(clean);
        return { label, prompt: label };
      },
    },
    {
      regex:
        /\b\*{0,2}((?:Option|Plan)\s+[A-D1-3])\*{0,2}(?:\s*\(([^)\n]{2,28})\)|\s*:\s*([^\n.;,]{2,28}))?/g,
      format: (token) => {
        const clean = token.replace(/\s+/g, " ").trim();
        return {
          label: msg.dockActionChooseToken(clean),
          prompt: msg.dockActionChoosePrompt(clean),
        };
      },
    },
  ];

  for (const spec of patterns) {
    const bucket = new Map<string, ExtractedOption>();
    for (const match of markdown.matchAll(spec.regex)) {
      const rawToken = match[1]?.trim();
      if (!rawToken) continue;
      const key = rawToken.replace(/\s+/g, "").toLowerCase();
      if (bucket.has(key)) continue;
      const detail = stripMarkdownNoise(match[2] ?? match[3] ?? "") || undefined;
      const { label, prompt } = spec.format(rawToken);
      bucket.set(key, { key, label, detail, prompt });
    }
    if (bucket.size >= 2) {
      for (const [k, v] of bucket) {
        if (found.size >= 3) break;
        found.set(k, v);
      }
      break;
    }
  }

  return [...found.values()];
}

/**
 * Distills high-confidence, zero-token predicted next actions and a concise takeaway
 * from the latest finished assistant reply and turn file changes.
 */
export function deriveSmartCapsuleBrief(input: {
  readonly sourceId: string;
  readonly assistantText: string | null;
  readonly changedFiles: ReadonlyArray<string>;
  readonly latestRunFailed: boolean;
  readonly locale: string;
}): SmartCapsuleBrief | null {
  const msg = resolveWeftMessages(input.locale);
  const text = input.assistantText?.trim() ?? "";
  const actions: SmartCapsuleAction[] = [];
  const seenUrls = new Set<string>();

  if (input.latestRunFailed) {
    actions.push({
      id: "fix-failure",
      kind: "fill-prompt",
      label: msg.dockActionFixError,
      detail: msg.dockActionFixErrorDetail,
      primary: true,
      payload: msg.dockActionFixErrorPrompt,
    });
  }

  // 1. Local dev preview URLs (highest convenience: 1-click open without hunting through text).
  const localUrls: URL[] = [];
  const externalUrls: URL[] = [];
  if (text) {
    for (const match of text.matchAll(URL_RE)) {
      const parsed = parseSafeHttpUrl(match[0]);
      if (!parsed) continue;
      if (IMAGE_EXT_RE.test(parsed.pathname)) continue;
      const normalized = parsed.href;
      if (seenUrls.has(normalized)) continue;
      seenUrls.add(normalized);
      if (isLocalPreviewUrl(parsed)) {
        localUrls.push(parsed);
      } else {
        externalUrls.push(parsed);
      }
    }
  }

  for (const url of localUrls.slice(0, 2)) {
    const portSuffix = url.port ? ` :${url.port}` : "";
    actions.push({
      id: `url:${url.href}`,
      kind: "open-url",
      label: msg.dockActionOpenPreview(portSuffix),
      detail: url.href,
      primary: actions.length === 0,
      payload: url.href,
    });
  }

  // 2. User-facing documents & deliverables (.md / .pdf / .docx / .pptx / .xlsx / .html).
  const extractedFiles = extractDocumentLinks(text, input.changedFiles);
  const docFiles = extractedFiles.filter((item) => item.isDoc);
  for (const doc of docFiles.slice(0, 2)) {
    const shortName =
      doc.displayName.length > 26 ? `${doc.displayName.slice(0, 24)}…` : doc.displayName;
    actions.push({
      id: `doc:${doc.path}`,
      kind: "open-doc",
      label: msg.dockActionOpenTarget(shortName),
      detail: doc.path,
      primary: actions.length === 0,
      payload: doc.path,
    });
  }

  // 3. Explicit decision choices proposed in the reply (e.g. 方案 A / 方案 B).
  const choices = text ? extractExplicitChoices(text, msg) : [];
  for (const choice of choices) {
    actions.push({
      id: `choice:${choice.key}`,
      kind: "reply-choice",
      label: choice.label,
      detail: choice.detail,
      primary: actions.length === 0,
      payload: choice.prompt,
    });
  }

  // 4. External reference URLs (PRs, releases, docs/project sites).
  for (const url of externalUrls.slice(0, 2)) {
    actions.push({
      id: `url:${url.href}`,
      kind: "open-url",
      label: formatExternalUrlLabel(url, msg),
      detail: url.href,
      primary: actions.length === 0,
      payload: url.href,
    });
  }

  // 5. Changed files from this turn -> surface diff only when paired with another deliverable or >= 3 files,
  // avoiding noisy permanent pills on small routine single-file code edits.
  const uniqueFiles = [...new Set(input.changedFiles.filter((file) => file.trim() !== ""))];
  if (uniqueFiles.length > 0 && (actions.length > 0 || uniqueFiles.length >= 3)) {
    actions.push({
      id: "open-diff",
      kind: "open-diff",
      label: msg.dockActionViewDiff(uniqueFiles.length),
      detail: uniqueFiles.slice(0, 3).map(basenameOf).join(" · "),
      primary: actions.length === 0,
      payload: "diff",
    });
  }

  // 6. Commit/acceptance follow-up prefill when the reply mentions pending commit/acceptance.
  if (
    text &&
    /(?:未提交|尚未提交|验收.*提交|ready to commit|uncommitted)/i.test(text) &&
    actions.length < 6
  ) {
    actions.push({
      id: "followup-commit",
      kind: "fill-prompt",
      label: msg.dockActionCommit,
      detail: msg.dockActionCommitDetail,
      payload: msg.dockActionCommitPrompt,
    });
  }

  if (actions.length === 0) return null;

  return {
    sourceId: input.sourceId,
    summary: text ? extractConciseSummary(text) : null,
    actions: actions.slice(0, 6),
  };
}

/**
 * Builds the deterministic, verified candidate whitelist sent to the fast model so it can rank
 * and label real URLs, documents, and diffs by ID without ever inventing paths or links.
 */
export function extractSmartCapsuleCandidates(input: {
  readonly assistantText: string | null;
  readonly changedFiles: ReadonlyArray<string>;
  readonly locale: string;
}): ReadonlyArray<SmartCapsuleCandidateEntry> {
  const msg = resolveWeftMessages(input.locale);
  const text = input.assistantText?.trim() ?? "";
  const candidates: SmartCapsuleCandidateEntry[] = [];
  const seenUrls = new Set<string>();

  const localUrls: URL[] = [];
  const externalUrls: URL[] = [];
  if (text) {
    for (const match of text.matchAll(URL_RE)) {
      const parsed = parseSafeHttpUrl(match[0]);
      if (!parsed || IMAGE_EXT_RE.test(parsed.pathname)) continue;
      if (seenUrls.has(parsed.href)) continue;
      seenUrls.add(parsed.href);
      if (isLocalPreviewUrl(parsed)) {
        localUrls.push(parsed);
      } else {
        externalUrls.push(parsed);
      }
    }
  }

  let urlIndex = 0;
  for (const url of localUrls.slice(0, 3)) {
    urlIndex += 1;
    const portSuffix = url.port ? ` :${url.port}` : "";
    candidates.push({
      id: `U${urlIndex}`,
      kind: "open-url",
      label: msg.dockActionOpenPreview(portSuffix),
      target: url.href,
      payload: url.href,
    });
  }

  const extractedFiles = extractDocumentLinks(text, input.changedFiles);
  let fileIndex = 0;
  for (const entry of extractedFiles.slice(0, 4)) {
    fileIndex += 1;
    const shortName =
      entry.displayName.length > 26 ? `${entry.displayName.slice(0, 24)}…` : entry.displayName;
    candidates.push({
      id: `F${fileIndex}`,
      kind: entry.isDoc ? "open-doc" : "open-file",
      label: msg.dockActionOpenTarget(shortName),
      target: entry.path,
      payload: entry.path,
    });
  }

  for (const url of externalUrls.slice(0, 2)) {
    urlIndex += 1;
    candidates.push({
      id: `U${urlIndex}`,
      kind: "open-url",
      label: formatExternalUrlLabel(url, msg),
      target: url.href,
      payload: url.href,
    });
  }

  const uniqueFiles = [...new Set(input.changedFiles.filter((file) => file.trim() !== ""))];
  if (uniqueFiles.length > 0) {
    const previewList = uniqueFiles.slice(0, 4).map(basenameOf).join(", ");
    candidates.push({
      id: "D1",
      kind: "open-diff",
      label: msg.dockActionViewDiff(uniqueFiles.length),
      target: `${uniqueFiles.length} files (${previewList})`,
      payload: "diff",
    });
  }

  return candidates.slice(0, 10);
}

/** Converts local whitelist candidates to the wire payload shape for `evie.assist.smartCapsule`. */
export function toWireSmartCapsuleCandidates(
  entries: ReadonlyArray<SmartCapsuleCandidateEntry>,
): ReadonlyArray<EvieSmartCapsuleCandidate> {
  return entries.map(({ id, kind, label, target }) => ({ id, kind, label, target }));
}

/**
 * Merges a fast-model `EvieSmartCapsuleResult` onto the grounded local whitelist and fallback
 * brief: every open action resolves its real payload strictly from local `candidates` by ID.
 */
export function mergeSmartCapsuleModelResult(input: {
  readonly sourceId: string;
  readonly baseBrief: SmartCapsuleBrief | null;
  readonly candidates: ReadonlyArray<SmartCapsuleCandidateEntry>;
  readonly modelResult: EvieSmartCapsuleResult;
}): SmartCapsuleBrief | null {
  const byId = new Map(input.candidates.map((candidate) => [candidate.id, candidate]));
  const actions: SmartCapsuleAction[] = [];
  const usedPayloads = new Set<string>();

  for (const pick of input.modelResult.picks) {
    const grounded = byId.get(pick.candidateId);
    if (!grounded) continue;
    const dedupeKey = `${grounded.kind}:${grounded.payload}`;
    if (usedPayloads.has(dedupeKey)) continue;
    usedPayloads.add(dedupeKey);
    actions.push({
      id: `ai-pick:${grounded.id}`,
      kind: grounded.kind,
      label: pick.label,
      detail: pick.detail ?? grounded.target,
      primary: actions.length === 0,
      payload: grounded.payload,
    });
  }

  for (const [index, suggestion] of input.modelResult.suggestions.entries()) {
    const dedupeKey = `${suggestion.kind}:${suggestion.replyText.toLowerCase()}`;
    if (usedPayloads.has(dedupeKey)) continue;
    usedPayloads.add(dedupeKey);
    actions.push({
      id: `ai-suggestion:${index}:${suggestion.label}`,
      kind: suggestion.kind,
      label: suggestion.label,
      detail: suggestion.detail,
      primary: actions.length === 0,
      recommended: suggestion.recommended,
      payload: suggestion.replyText,
    });
  }

  // Keep verified local high-value deliverables (failure fix, URLs, docs, diff) that were not
  // already surfaced by the model so nothing concrete ever gets lost in the expanded tray.
  if (input.baseBrief) {
    for (const localAction of input.baseBrief.actions) {
      if (actions.length >= 6) break;
      const isArtifactOrFix =
        localAction.id === "fix-failure" ||
        localAction.kind === "open-url" ||
        localAction.kind === "open-doc" ||
        localAction.kind === "open-diff";
      if (!isArtifactOrFix) continue;
      const dedupeKey = `${localAction.kind}:${localAction.payload}`;
      if (usedPayloads.has(dedupeKey)) continue;
      usedPayloads.add(dedupeKey);
      actions.push({
        ...localAction,
        primary: actions.length === 0,
      });
    }
  }

  if (actions.length === 0) return null;

  const headline = input.modelResult.headline.trim();
  return {
    sourceId: input.sourceId,
    summary: headline || input.baseBrief?.summary || null,
    actions: actions.slice(0, 6),
    refinedByModel: true,
  };
}
