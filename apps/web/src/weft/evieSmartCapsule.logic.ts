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

export type SmartActionTone =
  | "word"
  | "pdf"
  | "sheet"
  | "slide"
  | "markdown"
  | "web"
  | "diff"
  | "neutral";

export interface SmartCapsuleAction {
  readonly id: string;
  readonly kind: SmartActionKind;
  readonly label: string;
  /** Pinned format/port micro-tag (e.g. "DOCX", "PDF", ":5733") that never truncates. */
  readonly formatTag?: string | undefined;
  readonly tone?: SmartActionTone | undefined;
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
  readonly formatTag?: string | undefined;
  readonly tone?: SmartActionTone | undefined;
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
const WIDE_CHAR_RE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff00-\uff60\uffe0-\uffe6]/;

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

function charDisplayUnits(ch: string): number {
  return WIDE_CHAR_RE.test(ch) ? 2 : 1;
}

/**
 * Middle-truncates overly long filename stems while preserving both prefix and meaningful suffix
 * (e.g. dates, years, or version numbers like `sample-re…2027`), keeping extensions separate.
 */
export function formatMiddleTruncatedStem(rawStem: string, maxUnits = 24): string {
  const stem = rawStem.trim();
  const chars = Array.from(stem);
  const totalUnits = chars.reduce((sum, ch) => sum + charDisplayUnits(ch), 0);
  if (totalUnits <= maxUnits) return stem;

  const targetUnits = Math.max(8, maxUnits - 1);
  const headBudget = Math.ceil(targetUnits * 0.62);
  const tailBudget = targetUnits - headBudget;

  let head = "";
  let usedHead = 0;
  for (const ch of chars) {
    const w = charDisplayUnits(ch);
    if (usedHead + w > headBudget) break;
    head += ch;
    usedHead += w;
  }

  let tail = "";
  let usedTail = 0;
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    const ch = chars[i]!;
    const w = charDisplayUnits(ch);
    if (usedTail + w > tailBudget) break;
    tail = ch + tail;
    usedTail += w;
  }

  return `${head.trimEnd()}…${tail.trimStart()}`;
}

const GENERIC_FILLER_SUGGESTION_RE =
  /^(?:(?:继续|开始|去)?讨论(?:其余|其他|接下来|后续|别的|其它)(?:事情|事项|内容|话题)?|聊(?:点|聊)?(?:别的|其他|其它)|(?:继续|接着)(?:吧|推进|下一步|处理|聊)?|下一步|查看下一步|好的|收到|谢谢|感谢|没问题|知道了|明白了?|完成了?|搞定了?|continue|discuss\s+(?:other|next|remaining)\s+(?:things|topics|matters|items)|next\s+steps?|move\s+on|sounds?\s+good|looks?\s+good|thanks?|thank\s+you|got\s+it|ok(?:ay)?|done)[。！!？?.\s]*$/iu;

const GENERIC_FILLER_REPLY_PREFIX_RE =
  /^(?:(?:发版|发布|任务|改动)?(?:已)?完成[，,。\s]*)?(?:(?:我们)?(?:继续|开始)?讨论(?:其余|其他|接下来|后续|别的|其它)(?:事情|事项|内容|话题)?|聊(?:点|聊)?(?:别的|其他|其它)|继续(?:吧|下一步)?|continue|let'?s\s+discuss\s+(?:other|next|remaining)\s+(?:things|topics|matters))[。！!？?.\s]*$/iu;

const FINALIZED_RELEASE_RE = /(?:已提交并发布|已发布|发布完成|released|published)/i;

function isGenericFillerSuggestion(label: string, replyText: string): boolean {
  const cleanLabel = label.trim();
  const cleanReply = replyText.trim();
  if (!cleanLabel || !cleanReply) return true;
  return (
    GENERIC_FILLER_SUGGESTION_RE.test(cleanLabel) ||
    GENERIC_FILLER_SUGGESTION_RE.test(cleanReply) ||
    GENERIC_FILLER_REPLY_PREFIX_RE.test(cleanReply)
  );
}

function splitFileDisplay(fileName: string): {
  readonly stem: string;
  readonly displayName: string;
  readonly formatTag: string | undefined;
  readonly tone: SmartActionTone;
} {
  const trimmed = fileName.trim();
  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === trimmed.length - 1) {
    const truncated = formatMiddleTruncatedStem(trimmed);
    return {
      stem: truncated,
      displayName: truncated,
      formatTag: undefined,
      tone: "neutral",
    };
  }
  const rawStem = trimmed.slice(0, lastDot);
  const ext = trimmed.slice(lastDot + 1).toLowerCase();
  let tone: SmartActionTone = "neutral";
  let formatTag = ext.toUpperCase();

  if (ext === "doc" || ext === "docx") {
    tone = "word";
  } else if (ext === "pdf") {
    tone = "pdf";
  } else if (ext === "xls" || ext === "xlsx" || ext === "csv") {
    tone = "sheet";
  } else if (ext === "ppt" || ext === "pptx") {
    tone = "slide";
  } else if (ext === "md" || ext === "markdown") {
    tone = "markdown";
    formatTag = "MD";
  } else if (ext === "htm" || ext === "html") {
    tone = "web";
    formatTag = "HTML";
  }

  const stem = formatMiddleTruncatedStem(rawStem, 22);
  const cleanExt = ext.length <= 6 ? `.${ext}` : "";
  return {
    stem,
    displayName: `${stem}${cleanExt}`,
    formatTag: formatTag.length <= 6 ? formatTag : undefined,
    tone,
  };
}

function formatExternalUrlDisplay(
  url: URL,
  msg: WeftMessages,
): {
  readonly label: string;
  readonly detail: string | undefined;
  readonly isRelease: boolean;
} {
  const prMatch = /^\/[^/]+\/[^/]+\/pull\/(\d+)/.exec(url.pathname);
  if (url.hostname === "github.com" && prMatch?.[1]) {
    return { label: msg.dockActionOpenPr(prMatch[1]), detail: undefined, isRelease: false };
  }
  const releaseMatch = /^\/[^/]+\/[^/]+\/releases\/tag\/([^/]+)/.exec(url.pathname);
  if (url.hostname === "github.com" && releaseMatch?.[1]) {
    const rawTag = decodeURIComponent(releaseMatch[1]);
    const shortTag = formatMiddleTruncatedStem(rawTag, 22);
    return { label: msg.dockActionOpenRelease, detail: shortTag, isRelease: true };
  }
  const host = url.hostname.replace(/^www\./i, "");
  return { label: formatMiddleTruncatedStem(host, 24), detail: undefined, isRelease: false };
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

/**
 * Extracts ONLY user-facing deliverable documents (.md, .pdf, .docx, .pptx, .xlsx, .csv, .html, .txt),
 * filtering out incidental source-code references (.ts, .tsx, .css, .json, etc.).
 */
function extractDeliverableDocuments(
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
    if (!base || !DOC_EXT_RE.test(base)) continue;
    byPath.set(normalized, { path: normalized, displayName: base, isDoc: true });
  }

  for (const rawFile of changedFiles) {
    const normalized = normalizeFileLinkTarget(rawFile);
    if (!normalized || byPath.has(normalized)) continue;
    const base = basenameOf(normalized);
    if (!base || !DOC_EXT_RE.test(base)) continue;
    byPath.set(normalized, { path: normalized, displayName: base, isDoc: true });
  }

  return [...byPath.values()];
}

interface ExtractedOption {
  readonly key: string;
  readonly label: string;
  readonly detail: string | undefined;
  readonly prompt: string;
}

const DECISION_CUE_RE =
  /[？?]|(?:请选|选择|选哪|选一个|倾向|偏好|拍板|你觉得|你想|决定|先做哪|\b(?:which|choose|prefer|pick|decide)\b)/i;
const RETROSPECTIVE_DONE_RE =
  /(?:已完成|已实现|已落地|已废弃|已移除|已删除|修复|done|completed|implemented|removed|deprecated)/i;

function stripQuotedAndCodeSpans(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, "\n")
    .replace(/`[^`\n]+`/g, " ")
    .replace(/[「『“"][^」』”"\n]{1,80}[」』”"]/g, " ");
}

function extractExplicitChoices(
  markdown: string,
  msg: WeftMessages,
): ReadonlyArray<ExtractedOption> {
  const scrubbed = stripQuotedAndCodeSpans(markdown);
  const found = new Map<string, ExtractedOption>();
  const specs: ReadonlyArray<{
    readonly lineRegex: RegExp;
    readonly inlineSentenceRegex: RegExp;
    readonly format: (token: string) => { readonly label: string; readonly prompt: string };
  }> = [
    {
      lineRegex:
        /^[ \t]*(?:[-*+]|\d+[.)]|#{1,4})[ \t]+\*{0,2}(方案\s*[A-D1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)]|[：:]\s*([^\n。；，]{2,26}))?/gm,
      inlineSentenceRegex:
        /(?:请选择|选择|选哪|选一个|倾向|偏好|你想|你要|你更|采用|先做)[^\n。！？?!]{0,20}\*{0,2}(方案\s*[A-D1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)])?[^\n。！？?!]{0,18}(?:还是|或者|或)[^\n。！？?!]{0,12}\*{0,2}(方案\s*[A-D1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)])?/g,
      format: (token) => {
        const clean = token.replace(/\s+/g, " ").trim();
        return {
          label: msg.dockActionChooseToken(clean),
          prompt: msg.dockActionChoosePrompt(clean),
        };
      },
    },
    {
      lineRegex:
        /^[ \t]*(?:[-*+]|\d+[.)]|#{1,4})[ \t]+\*{0,2}(包\s*[1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)]|[：:]\s*([^\n。；，]{2,26}))?/gm,
      inlineSentenceRegex:
        /(?:请选择|选择|选哪|选一个|倾向|偏好|你想|你要|你更|先做)[^\n。！？?!]{0,20}\*{0,2}(包\s*[1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)])?[^\n。！？?!]{0,18}(?:还是|或者|或)[^\n。！？?!]{0,12}\*{0,2}(包\s*[1-3])\*{0,2}(?:[（(]([^）)\n]{2,26})[）)])?/g,
      format: (token) => {
        const clean = token.replace(/\s+/g, " ").trim();
        const label = msg.dockActionPackToken(clean);
        return { label, prompt: label };
      },
    },
    {
      lineRegex:
        /^[ \t]*(?:[-*+]|\d+[.)]|#{1,4})[ \t]+\*{0,2}((?:Option|Plan)\s+[A-D1-3])\*{0,2}(?:\s*\(([^)\n]{2,28})\)|\s*:\s*([^\n.;,]{2,28}))?/gm,
      inlineSentenceRegex:
        /\b(?:choose|pick|prefer|select|between|want)\b[^\n.!?]{0,24}\*{0,2}((?:Option|Plan)\s+[A-D1-3])\*{0,2}(?:\s*\(([^)\n]{2,28})\))?[^\n.!?]{0,18}\bor\b[^\n.!?]{0,12}\*{0,2}((?:Option|Plan)\s+[A-D1-3])\*{0,2}(?:\s*\(([^)\n]{2,28})\))?/gi,
      format: (token) => {
        const clean = token.replace(/\s+/g, " ").trim();
        return {
          label: msg.dockActionChooseToken(clean),
          prompt: msg.dockActionChoosePrompt(clean),
        };
      },
    },
  ];

  const hasDecisionCue = DECISION_CUE_RE.test(scrubbed);

  for (const spec of specs) {
    // Path 1: Dedicated option list/heading items (e.g. "- **方案 A（...）**：...").
    const lineBucket = new Map<
      string,
      { readonly opt: ExtractedOption; readonly rawLine: string }
    >();
    for (const match of scrubbed.matchAll(spec.lineRegex)) {
      const rawToken = match[1]?.trim();
      if (!rawToken) continue;
      const key = rawToken.replace(/\s+/g, "").toLowerCase();
      if (lineBucket.has(key)) continue;
      const detail = stripMarkdownNoise(match[2] ?? match[3] ?? "") || undefined;
      const { label, prompt } = spec.format(rawToken);
      lineBucket.set(key, { opt: { key, label, detail, prompt }, rawLine: match[0] });
    }
    if (lineBucket.size >= 2) {
      const allRetrospective = [...lineBucket.values()].every((entry) =>
        RETROSPECTIVE_DONE_RE.test(entry.rawLine),
      );
      if (!allRetrospective || hasDecisionCue) {
        for (const [k, v] of lineBucket) {
          if (found.size >= 3) break;
          found.set(k, v.opt);
        }
        break;
      }
    }

    // Path 2: Explicit inline choice prompt ("请选择 方案 A 还是 方案 B").
    const inlineBucket = new Map<string, ExtractedOption>();
    for (const match of scrubbed.matchAll(spec.inlineSentenceRegex)) {
      if (RETROSPECTIVE_DONE_RE.test(match[0])) continue;
      const pairs: ReadonlyArray<readonly [string | undefined, string | undefined]> = [
        [match[1], match[2]],
        [match[3], match[4]],
      ];
      for (const [rawToken, rawDetail] of pairs) {
        const token = rawToken?.trim();
        if (!token) continue;
        const key = token.replace(/\s+/g, "").toLowerCase();
        if (inlineBucket.has(key)) continue;
        const detail = stripMarkdownNoise(rawDetail ?? "") || undefined;
        const { label, prompt } = spec.format(token);
        inlineBucket.set(key, { key, label, detail, prompt });
      }
    }
    if (inlineBucket.size >= 2) {
      for (const [k, v] of inlineBucket) {
        if (found.size >= 3) break;
        found.set(k, v);
      }
      break;
    }
  }

  return [...found.values()];
}

function sanitizeHumanDetail(detail: string | undefined): string | undefined {
  if (!detail) return undefined;
  const trimmed = detail.trim();
  if (!trimmed) return undefined;
  // Drop raw filesystem paths and long raw URLs — they truncate awkwardly and add noise.
  if (/^(?:file:\/\/|\/|[A-Za-z]:\\|https?:\/\/)/i.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Distills high-confidence, zero-token predicted next actions and a concise takeaway
 * from the latest finished assistant reply and turn file changes.
 * Priority: failure fix -> blocking explicit choices -> end deliverables -> concrete pending next step.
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

  // Extract URLs first so we know local previews vs external links (e.g. finalized Releases).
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

  // Explicit decision choices proposed in the reply (e.g. 方案 A / 方案 B) take priority over links.
  const choices = text ? extractExplicitChoices(text, msg) : [];
  if (!input.latestRunFailed && choices.length >= 2) {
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
  }

  // 1. Local dev preview URLs (highest deliverable convenience: 1-click open without hunting through text).
  const hasMultipleLocalUrls = localUrls.length > 1;
  for (const url of localUrls.slice(0, 2)) {
    const portTag = url.port ? `:${url.port}` : "";
    actions.push({
      id: `url:${url.href}`,
      kind: "open-url",
      label:
        hasMultipleLocalUrls && portTag
          ? msg.dockActionOpenPreview(` ${portTag}`)
          : msg.dockActionOpenPreview(""),
      tone: "web",
      detail: url.host,
      primary: actions.length === 0,
      payload: url.href,
    });
  }

  // 2. User-facing deliverable documents (.md / .pdf / .docx / .pptx / .xlsx / .html); incidental source files excluded.
  const docFiles = extractDeliverableDocuments(text, input.changedFiles);
  for (const doc of docFiles.slice(0, 2)) {
    const display = splitFileDisplay(doc.displayName);
    actions.push({
      id: `doc:${doc.path}`,
      kind: "open-doc",
      label: display.displayName,
      formatTag: display.formatTag,
      tone: display.tone,
      primary: actions.length === 0,
      payload: doc.path,
    });
  }

  // 3. External reference URLs (PRs, releases, docs/project sites).
  let hasFinalizedRelease = false;
  for (const url of externalUrls.slice(0, 2)) {
    const extDisplay = formatExternalUrlDisplay(url, msg);
    if (extDisplay.isRelease && FINALIZED_RELEASE_RE.test(text)) {
      hasFinalizedRelease = true;
    }
    actions.push({
      id: `url:${url.href}`,
      kind: "open-url",
      label: extDisplay.label,
      tone: "web",
      detail: extDisplay.detail,
      primary: actions.length === 0,
      payload: url.href,
    });
  }

  // 4. Overall diff summary: surface when paired with another deliverable or >= 3 files,
  // but skip when a release was just committed & published so the Release stays the clean single deliverable.
  const uniqueFiles = [...new Set(input.changedFiles.filter((file) => file.trim() !== ""))];
  if (
    !hasFinalizedRelease &&
    uniqueFiles.length > 0 &&
    (actions.length > 0 || uniqueFiles.length >= 3)
  ) {
    actions.push({
      id: "open-diff",
      kind: "open-diff",
      label: msg.dockActionViewDiff(uniqueFiles.length),
      tone: "diff",
      detail: uniqueFiles.slice(0, 2).map(basenameOf).join(" · "),
      primary: actions.length === 0,
      payload: "diff",
    });
  }

  // 5. Commit/acceptance follow-up prefill when the reply mentions pending commit/acceptance.
  if (
    text &&
    /(?:未提交|尚未提交|验收.*提交|ready to commit|uncommitted)/i.test(text) &&
    actions.length < 4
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
    actions: actions.slice(0, 4),
  };
}

/**
 * Builds the deterministic, verified candidate whitelist sent to the fast model so it can rank
 * and label real URLs, deliverable documents, and overall diffs by ID without ever inventing
 * paths or pulling in incidental source-code references (.ts/.tsx/.css).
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
  const hasMultipleLocalUrls = localUrls.length > 1;
  for (const url of localUrls.slice(0, 3)) {
    urlIndex += 1;
    const portTag = url.port ? `:${url.port}` : "";
    candidates.push({
      id: `U${urlIndex}`,
      kind: "open-url",
      label:
        hasMultipleLocalUrls && portTag
          ? msg.dockActionOpenPreview(` ${portTag}`)
          : msg.dockActionOpenPreview(""),
      tone: "web",
      target: url.host,
      payload: url.href,
    });
  }

  // Strictly deliverable documents only — incidental source files (.ts/.tsx/.css) never enter candidates.
  const deliverableDocs = extractDeliverableDocuments(text, input.changedFiles);
  let fileIndex = 0;
  for (const entry of deliverableDocs.slice(0, 4)) {
    fileIndex += 1;
    const display = splitFileDisplay(entry.displayName);
    candidates.push({
      id: `F${fileIndex}`,
      kind: "open-doc",
      label: display.displayName,
      formatTag: display.formatTag,
      tone: display.tone,
      target: entry.path,
      payload: entry.path,
    });
  }

  for (const url of externalUrls.slice(0, 2)) {
    urlIndex += 1;
    const extDisplay = formatExternalUrlDisplay(url, msg);
    candidates.push({
      id: `U${urlIndex}`,
      kind: "open-url",
      label: extDisplay.label,
      tone: "web",
      target: extDisplay.detail ?? url.href,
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
      tone: "diff",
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

function cleanModelActionLabel(raw: string): string {
  const label = raw.trim().replace(/^(?:(?:打开|查看)\s*|(?:open|view)\s+)/i, "");
  return formatMiddleTruncatedStem(label || raw.trim(), 26);
}

/**
 * Merges a fast-model `EvieSmartCapsuleResult` onto the grounded local whitelist and fallback
 * brief: every open action resolves its real payload strictly from local `candidates` by ID,
 * filler wrap-up suggestions are rejected, and blocking choices lead cleanly.
 */
export function mergeSmartCapsuleModelResult(input: {
  readonly sourceId: string;
  readonly baseBrief: SmartCapsuleBrief | null;
  readonly candidates: ReadonlyArray<SmartCapsuleCandidateEntry>;
  readonly modelResult: EvieSmartCapsuleResult;
}): SmartCapsuleBrief | null {
  const byId = new Map(input.candidates.map((candidate) => [candidate.id, candidate]));
  const pickActions: SmartCapsuleAction[] = [];
  const choiceActions: SmartCapsuleAction[] = [];
  const followUpActions: SmartCapsuleAction[] = [];
  const usedPayloads = new Set<string>();

  for (const pick of input.modelResult.picks) {
    const grounded = byId.get(pick.candidateId);
    if (!grounded || grounded.kind === "open-file") continue;
    const dedupeKey = `${grounded.kind}:${grounded.payload}`;
    if (usedPayloads.has(dedupeKey)) continue;
    usedPayloads.add(dedupeKey);
    const cleanedLabel =
      grounded.kind === "open-doc" ? cleanModelActionLabel(pick.label) : pick.label.trim();
    const detail = sanitizeHumanDetail(pick.detail) ?? sanitizeHumanDetail(grounded.target);
    pickActions.push({
      id: `ai-pick:${grounded.id}`,
      kind: grounded.kind,
      label: cleanedLabel,
      formatTag: grounded.formatTag,
      tone: grounded.tone,
      detail,
      payload: grounded.payload,
    });
  }

  for (const [index, suggestion] of input.modelResult.suggestions.entries()) {
    if (isGenericFillerSuggestion(suggestion.label, suggestion.replyText)) continue;
    const dedupeKey = `${suggestion.kind}:${suggestion.replyText.toLowerCase()}`;
    if (usedPayloads.has(dedupeKey)) continue;
    usedPayloads.add(dedupeKey);
    const action: SmartCapsuleAction = {
      id: `ai-suggestion:${index}:${suggestion.label}`,
      kind: suggestion.kind,
      label: suggestion.label,
      detail: suggestion.detail,
      recommended: suggestion.kind === "reply-choice" ? suggestion.recommended : undefined,
      payload: suggestion.replyText,
    };
    if (suggestion.kind === "reply-choice") {
      choiceActions.push(action);
    } else {
      followUpActions.push(action);
    }
  }

  // Only preserve `recommended` when at least 2 reply choices are being compared.
  const normalizedChoices =
    choiceActions.length >= 2
      ? choiceActions
      : choiceActions.map(({ recommended: _drop, ...rest }) => rest);

  // Respect the model's curation while still protecting local failure fixes, local previews,
  // and deliverable docs that must never vanish. Intentionally omit unpicked diffs/external links
  // so finalized tasks (e.g. a published Release) stay a crisp single-action capsule.
  const hasBlockingDecision = normalizedChoices.length >= 2;
  const preservedLocal: SmartCapsuleAction[] = [];
  if (input.baseBrief) {
    for (const localAction of input.baseBrief.actions) {
      const isFailureFix = localAction.id === "fix-failure";
      const isLocalPreview =
        localAction.kind === "open-url" &&
        (() => {
          const parsed = parseSafeHttpUrl(localAction.payload);
          return parsed !== null && isLocalPreviewUrl(parsed);
        })();
      const isDeliverableDoc = localAction.kind === "open-doc";
      if (!isFailureFix && !isLocalPreview && !isDeliverableDoc) continue;
      const dedupeKey = `${localAction.kind}:${localAction.payload}`;
      if (usedPayloads.has(dedupeKey)) continue;
      usedPayloads.add(dedupeKey);
      preservedLocal.push(localAction);
    }
  }

  // Dominant intent order: failure fix -> blocking 2+ choice decision -> curated picks & preserved deliverables -> follow-ups.
  const failureFixes = preservedLocal.filter((action) => action.id === "fix-failure");
  const otherPreserved = preservedLocal.filter((action) => action.id !== "fix-failure");
  const ordered = hasBlockingDecision
    ? [...failureFixes, ...normalizedChoices, ...pickActions, ...otherPreserved, ...followUpActions]
    : [
        ...failureFixes,
        ...pickActions,
        ...otherPreserved,
        ...normalizedChoices,
        ...followUpActions,
      ];

  const finalActions = ordered.slice(0, 4).map((action, index) => ({
    ...action,
    primary: index === 0,
  }));

  if (finalActions.length === 0) return null;

  const headline = input.modelResult.headline.trim();
  return {
    sourceId: input.sourceId,
    summary: headline || input.baseBrief?.summary || null,
    actions: finalActions,
    refinedByModel: true,
  };
}
