import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type {
  EvieThreadResourceAttachment,
  EvieThreadResourceFile,
  EvieThreadResourceUrl,
  EvieThreadResourcesResult,
} from "@t3tools/shared/evieAssistContracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>`)\]]+/gi;
const DIAGNOSTIC_CMD_RE =
  /^\s*(?:ssh|scp|rsync|curl|wget|dig|nslookup|host|ping|traceroute|lsof|netstat|ss|nc|ncat|nmap|whois)\b/i;
const LOCAL_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\[::\]|host\.docker\.internal)$/i;
const NOISE_LOCAL_PATH_RE =
  /^\/(?:api\/|healthz?$|readyz?$|livez?$|metrics$|_next\/|assets\/|static\/|__vite|@vite|@fs|node_modules\/|favicon\.ico$)/i;

function trimTrailingPunctuation(raw: string): string {
  return raw.replace(/[.,;:!?'"`)\]]+$/u, "");
}

function normalizeUrlCandidate(
  raw: string,
): { readonly url: string; readonly isLocal: boolean } | null {
  const cleaned = trimTrailingPunctuation(raw.trim());
  if (cleaned.length < 8) return null;
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  const isLocal = LOCAL_HOST_RE.test(host) || host.endsWith(".local");
  if (isLocal) {
    if (host === "0.0.0.0" || host === "[::]" || host === "::") {
      parsed.hostname = "localhost";
    }
    if (NOISE_LOCAL_PATH_RE.test(parsed.pathname)) {
      return null;
    }
  }
  const normalized = parsed.toString().replace(/\/$/u, parsed.pathname === "/" ? "/" : "");
  return { url: normalized, isLocal };
}

function mapFileKind(operation: string | undefined): EvieThreadResourceFile["kind"] {
  const normalized = operation?.trim().toLowerCase();
  if (normalized === "create" || normalized === "add" || normalized === "created") return "created";
  if (normalized === "delete" || normalized === "remove" || normalized === "deleted") {
    return "deleted";
  }
  return "modified";
}

function extractUrlsFromText(
  text: string,
): ReadonlyArray<{ readonly url: string; readonly isLocal: boolean }> {
  const matches = text.match(URL_IN_TEXT_RE) ?? [];
  const seen = new Set<string>();
  const out: Array<{ readonly url: string; readonly isLocal: boolean }> = [];
  for (const raw of matches) {
    const normalized = normalizeUrlCandidate(raw);
    if (!normalized || seen.has(normalized.url)) continue;
    seen.add(normalized.url);
    out.push(normalized);
  }
  return out;
}

/**
 * Pure server-side extractor for Outputs & Sources.
 * Applies Alma's denoising heuristics: skips diagnostic/ssh command URLs, drops command outputs
 * emitting >=4 distinct URLs (log/package dumps), filters local API/health/asset paths, and
 * rewrites 0.0.0.0/[::] to localhost.
 */
export function extractThreadResourcesFromData(input: {
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
}): EvieThreadResourcesResult {
  const filesByPath = new Map<
    string,
    {
      path: string;
      kind: EvieThreadResourceFile["kind"];
      additions: number;
      deletions: number;
      count: number;
      lastSeenAt?: string;
    }
  >();
  const urlsByHref = new Map<string, EvieThreadResourceUrl>();
  const attachmentsById = new Map<string, EvieThreadResourceAttachment>();

  const recordFile = (
    path: string,
    kind: EvieThreadResourceFile["kind"],
    additions: number | undefined,
    deletions: number | undefined,
    at: string | undefined,
  ) => {
    const trimmed = path.trim();
    if (!trimmed) return;
    const existing = filesByPath.get(trimmed);
    if (existing) {
      existing.count += 1;
      existing.additions += additions ?? 0;
      existing.deletions += deletions ?? 0;
      if (kind !== "read") existing.kind = kind;
      if (at) existing.lastSeenAt = at;
      return;
    }
    filesByPath.set(trimmed, {
      path: trimmed,
      kind,
      additions: additions ?? 0,
      deletions: deletions ?? 0,
      count: 1,
      ...(at ? { lastSeenAt: at } : {}),
    });
  };

  const recordUrl = (url: string, isLocal: boolean, label?: string, command?: string) => {
    if (urlsByHref.has(url)) return;
    urlsByHref.set(url, {
      url,
      kind: isLocal ? "local" : "web",
      ...(label ? { label } : {}),
      ...(command ? { command } : {}),
    });
  };

  for (const item of input.turnItems) {
    const seenAt = typeof item.updatedAt === "string" ? item.updatedAt : undefined;
    if (item.type === "file_change") {
      if (item.changes && item.changes.length > 0) {
        for (const change of item.changes) {
          recordFile(
            change.path,
            mapFileKind(change.operation ?? item.operation),
            item.additions,
            item.deletions,
            seenAt,
          );
        }
      } else {
        recordFile(
          item.fileName,
          mapFileKind(item.operation),
          item.additions,
          item.deletions,
          seenAt,
        );
      }
      continue;
    }

    if (item.type === "command_execution") {
      const cmd = item.input.trim();
      if (DIAGNOSTIC_CMD_RE.test(cmd)) continue;
      const output = item.output ?? "";
      if (!output) continue;
      const found = extractUrlsFromText(output);
      // Command outputs dumping >=4 distinct URLs are typically logs/registries, not a dev server.
      if (found.length === 0 || found.length >= 4) continue;
      const shortCmd = cmd.length > 80 ? `${cmd.slice(0, 79)}…` : cmd;
      for (const entry of found) {
        if (entry.isLocal) {
          recordUrl(entry.url, true, undefined, shortCmd);
        }
      }
      continue;
    }

    if (item.type === "web_search" && item.results) {
      for (const result of item.results) {
        if (!result.url) continue;
        const candidate = normalizeUrlCandidate(result.url);
        if (!candidate) continue;
        recordUrl(candidate.url, candidate.isLocal, result.title || undefined);
      }
    }
  }

  for (const message of input.messages) {
    if (message.attachments && message.attachments.length > 0) {
      for (const attachment of message.attachments) {
        if (attachmentsById.has(attachment.id)) continue;
        attachmentsById.set(attachment.id, {
          id: attachment.id,
          name: attachment.name,
          ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
          ...(typeof attachment.sizeBytes === "number" ? { sizeBytes: attachment.sizeBytes } : {}),
        });
      }
    }
    const found = extractUrlsFromText(message.text);
    if (found.length >= 8) continue;
    for (const entry of found) {
      recordUrl(entry.url, entry.isLocal);
    }
  }

  const files: EvieThreadResourceFile[] = [...filesByPath.values()]
    .toSorted((left, right) => (right.lastSeenAt ?? "").localeCompare(left.lastSeenAt ?? ""))
    .map((entry) => ({
      path: entry.path,
      kind: entry.kind,
      ...(entry.additions > 0 ? { additions: entry.additions } : {}),
      ...(entry.deletions > 0 ? { deletions: entry.deletions } : {}),
      count: entry.count,
      ...(entry.lastSeenAt ? { lastSeenAt: entry.lastSeenAt } : {}),
    }));

  const urls = [...urlsByHref.values()].toSorted((left, right) => {
    if (left.kind !== right.kind) return left.kind === "local" ? -1 : 1;
    return left.url.localeCompare(right.url);
  });

  return {
    files,
    urls,
    attachments: [...attachmentsById.values()],
  };
}

export const getThreadResources = Effect.fn("EvieAssist.getThreadResources")(function* (
  threadId: ThreadId,
) {
  const threadsOpt = yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService);
  if (Option.isNone(threadsOpt)) {
    return { files: [], urls: [], attachments: [] } satisfies EvieThreadResourcesResult;
  }
  const records = yield* threadsOpt.value
    .getThreadRecords(threadId, ["messages", "turnItems"], {
      messageRoles: ["user", "assistant"],
      turnItemTypes: ["file_change", "command_execution", "web_search"],
    })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!records) {
    return { files: [], urls: [], attachments: [] } satisfies EvieThreadResourcesResult;
  }
  return extractThreadResourcesFromData({
    turnItems: records.turnItems,
    messages: records.messages,
  });
});
