import { downloadPlanAsTextFile, normalizePlanMarkdownForExport } from "../proposedPlan";

const MAX_SLUG_CHARS = 40;

function extractHeadingOrOpening(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("```") || trimmed.startsWith("~~~")) continue;
    const stripped = trimmed
      .replace(/^#+\s*/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[`*_~>]/g, "")
      .trim();
    if (stripped.length > 0) {
      return stripped;
    }
  }
  return "";
}

function sanitizeFilenameSlug(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/^[.-]+|-+$/g, "")
    .slice(0, MAX_SLUG_CHARS)
    .replace(/^[.-]+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "evie-reply";
}

function formatLocalDateStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

export function buildAssistantReplyMarkdownFilename(
  markdown: string,
  now: Date = new Date(),
): string {
  const slug = sanitizeFilenameSlug(extractHeadingOrOpening(markdown));
  return `${slug}-${formatLocalDateStamp(now)}.md`;
}

export function exportAssistantReplyAsMarkdown(markdown: string, now: Date = new Date()): string {
  const filename = buildAssistantReplyMarkdownFilename(markdown, now);
  downloadPlanAsTextFile(filename, normalizePlanMarkdownForExport(markdown));
  return filename;
}
