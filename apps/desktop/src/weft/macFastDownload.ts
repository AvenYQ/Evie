// oxlint-disable effecttsgo/node-builtin-import -- Weft-only macOS updater accelerator running outside Effect fibers.
// oxlint-disable effecttsgo/global-date -- Progress rate sampling only needs wall-clock elapsed time.
// oxlint-disable effecttsgo/global-timers -- Chunk timeout and retry backoff run in plain Promise workers outside Effect fibers.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import type * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

interface BlockmapFile {
  readonly name: string;
  readonly offset: number;
  readonly checksums: ReadonlyArray<string>;
  readonly sizes: ReadonlyArray<number>;
}

interface ParsedBlockmap {
  readonly version: string;
  readonly files: ReadonlyArray<BlockmapFile>;
}

interface DifferentialCopySpan {
  readonly kind: "copy";
  readonly sourceOffset: number;
  readonly targetOffset: number;
  readonly length: number;
}

interface DifferentialDownloadSpan {
  readonly kind: "download";
  readonly targetOffset: number;
  readonly length: number;
}

interface DifferentialPlan {
  readonly totalBytes: number;
  readonly reusedBytes: number;
  readonly downloadBytes: number;
  readonly copies: ReadonlyArray<DifferentialCopySpan>;
  readonly downloads: ReadonlyArray<DifferentialDownloadSpan>;
}

interface FastDownloadProgress {
  readonly percent: number;
  readonly transferred: number;
  readonly total: number;
  readonly bytesPerSecond: number;
  readonly delta: number;
}

interface FastDownloadResult {
  readonly strategy: "delta" | "parallel";
  readonly totalBytes: number;
  readonly reusedBytes: number;
  readonly resumedBytes: number;
  readonly downloadedBytes: number;
  readonly blockmapBytes: Buffer | null;
}

interface PersistedResumeState {
  readonly sha512: string;
  readonly totalBytes: number;
  readonly strategy: "delta" | "parallel";
  readonly baseFingerprint: string | null;
  readonly copiesDone: boolean;
  readonly completedRanges: ReadonlyArray<readonly [number, number]>;
}

export type FastFetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_CONCURRENCY = 6;
const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_COALESCE_GAP_BYTES = 4 * 1024;
const MIN_PARALLEL_BYTES = 4 * 1024 * 1024;
const MAX_DELTA_DOWNLOAD_RATIO = 0.92;
const CHUNK_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 12_000;
const MAX_CHUNK_ATTEMPTS = 3;
const MAX_REDIRECTS = 5;
const COPY_BUFFER_BYTES = 1024 * 1024;
const PROGRESS_INTERVAL_MS = 150;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function parseBlockmap(gzipped: Uint8Array): ParsedBlockmap | null {
  try {
    const json = NodeZlib.gunzipSync(gzipped).toString("utf8");
    const parsed = JSON.parse(json) as {
      version?: unknown;
      files?: Array<{
        name?: unknown;
        offset?: unknown;
        checksums?: unknown;
        sizes?: unknown;
      }>;
    };
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray(parsed.files) ||
      parsed.files.length === 0
    ) {
      return null;
    }
    const files: BlockmapFile[] = [];
    for (const file of parsed.files) {
      if (
        !file ||
        typeof file !== "object" ||
        !Array.isArray(file.checksums) ||
        !Array.isArray(file.sizes) ||
        file.checksums.length === 0 ||
        file.checksums.length !== file.sizes.length
      ) {
        return null;
      }
      const checksums: string[] = [];
      const sizes: number[] = [];
      for (let i = 0; i < file.checksums.length; i += 1) {
        const hash = file.checksums[i];
        const size = file.sizes[i];
        if (
          typeof hash !== "string" ||
          typeof size !== "number" ||
          !Number.isInteger(size) ||
          size <= 0
        ) {
          return null;
        }
        checksums.push(hash);
        sizes.push(size);
      }
      files.push({
        name: typeof file.name === "string" ? file.name : "file",
        offset: typeof file.offset === "number" && Number.isInteger(file.offset) ? file.offset : 0,
        checksums,
        sizes,
      });
    }
    return {
      version: typeof parsed.version === "string" ? parsed.version : "2",
      files,
    };
  } catch {
    return null;
  }
}

function blockmapTotalSize(blockmap: ParsedBlockmap): number {
  const file = blockmap.files[0];
  if (!file) return 0;
  let total = file.offset;
  for (const size of file.sizes) total += size;
  return total;
}

function splitDownloadSpan(
  targetOffset: number,
  length: number,
  maxChunkBytes: number,
): ReadonlyArray<DifferentialDownloadSpan> {
  const spans: DifferentialDownloadSpan[] = [];
  let cursor = targetOffset;
  let remaining = length;
  while (remaining > 0) {
    const piece = Math.min(remaining, maxChunkBytes);
    spans.push({ kind: "download", targetOffset: cursor, length: piece });
    cursor += piece;
    remaining -= piece;
  }
  return spans;
}

/**
 * Plans local copy spans (from `oldBlockmap`) and remote HTTP Range download spans (for changed
 * blocks in `newBlockmap`). Coalesces adjacent copies, merges tiny gaps between download runs to
 * reduce HTTP round-trips, and splits large downloads into parallel-friendly chunks.
 */
export function planDifferentialDownload(
  oldBlockmap: ParsedBlockmap,
  newBlockmap: ParsedBlockmap,
  options?: {
    readonly maxChunkBytes?: number;
    readonly maxCoalesceGapBytes?: number;
  },
): DifferentialPlan | null {
  const oldFile = oldBlockmap.files[0];
  const newFile = newBlockmap.files[0];
  if (!oldFile || !newFile || oldFile.offset !== 0 || newFile.offset !== 0) {
    return null;
  }
  const maxChunkBytes = options?.maxChunkBytes ?? DEFAULT_CHUNK_BYTES;
  const maxGap = options?.maxCoalesceGapBytes ?? MAX_COALESCE_GAP_BYTES;

  // Map checksum -> list of { offset, size } in the old archive.
  const oldLookup = new Map<string, { readonly offset: number; readonly size: number }>();
  let oldCursor = oldFile.offset;
  for (let i = 0; i < oldFile.checksums.length; i += 1) {
    const hash = oldFile.checksums[i]!;
    const size = oldFile.sizes[i]!;
    if (!oldLookup.has(hash)) {
      oldLookup.set(hash, { offset: oldCursor, size });
    }
    oldCursor += size;
  }

  const rawCopies: DifferentialCopySpan[] = [];
  const rawDownloads: DifferentialDownloadSpan[] = [];
  let newCursor = newFile.offset;
  let reusedBytes = 0;
  let downloadBytes = 0;

  for (let i = 0; i < newFile.checksums.length; i += 1) {
    const hash = newFile.checksums[i]!;
    const size = newFile.sizes[i]!;
    const match = oldLookup.get(hash);
    if (match && match.size === size) {
      const prev = rawCopies[rawCopies.length - 1];
      if (
        prev &&
        prev.sourceOffset + prev.length === match.offset &&
        prev.targetOffset + prev.length === newCursor
      ) {
        rawCopies[rawCopies.length - 1] = {
          kind: "copy",
          sourceOffset: prev.sourceOffset,
          targetOffset: prev.targetOffset,
          length: prev.length + size,
        };
      } else {
        rawCopies.push({
          kind: "copy",
          sourceOffset: match.offset,
          targetOffset: newCursor,
          length: size,
        });
      }
      reusedBytes += size;
    } else {
      const prev = rawDownloads[rawDownloads.length - 1];
      if (prev && prev.targetOffset + prev.length === newCursor) {
        rawDownloads[rawDownloads.length - 1] = {
          kind: "download",
          targetOffset: prev.targetOffset,
          length: prev.length + size,
        };
      } else {
        rawDownloads.push({
          kind: "download",
          targetOffset: newCursor,
          length: size,
        });
      }
      downloadBytes += size;
    }
    newCursor += size;
  }

  // Merge tiny gaps between adjacent download spans to avoid hundreds of tiny Range requests.
  const coalescedDownloads: DifferentialDownloadSpan[] = [];
  for (const span of rawDownloads) {
    const prev = coalescedDownloads[coalescedDownloads.length - 1];
    if (prev) {
      const gap = span.targetOffset - (prev.targetOffset + prev.length);
      if (gap >= 0 && gap <= maxGap && prev.length + gap + span.length <= maxChunkBytes) {
        coalescedDownloads[coalescedDownloads.length - 1] = {
          kind: "download",
          targetOffset: prev.targetOffset,
          length: prev.length + gap + span.length,
        };
        downloadBytes += gap;
        continue;
      }
    }
    coalescedDownloads.push(span);
  }

  const chunkedDownloads: DifferentialDownloadSpan[] = [];
  for (const span of coalescedDownloads) {
    chunkedDownloads.push(...splitDownloadSpan(span.targetOffset, span.length, maxChunkBytes));
  }

  return {
    totalBytes: newCursor,
    reusedBytes,
    downloadBytes,
    copies: rawCopies,
    downloads: chunkedDownloads,
  };
}

function normalizeHeaders(input: NodeHttp.OutgoingHttpHeaders | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    out[key] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return out;
}

async function fetchWithSafeRedirects(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  fetchFn: FastFetchFn,
): Promise<{ readonly response: Response; readonly finalUrl: string }> {
  let currentUrl = new URL(url);
  let activeHeaders = { ...headers };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetchFn(currentUrl.href, {
        method: "GET",
        headers: activeHeaders,
        redirect: "manual",
        signal: controller.signal,
      });
      const location = REDIRECT_STATUSES.has(response.status)
        ? response.headers.get("location")
        : null;
      if (!location) {
        return { response, finalUrl: currentUrl.href };
      }
      void response.body?.cancel?.().catch(() => undefined);
      const nextUrl = new URL(location, currentUrl);
      if (currentUrl.protocol === "https:" && nextUrl.protocol === "http:") {
        throw new Error("Refused HTTPS-to-HTTP redirect during update download");
      }
      if (nextUrl.origin !== currentUrl.origin) {
        const stripped: Record<string, string> = {};
        for (const [key, value] of Object.entries(activeHeaders)) {
          if (key.toLowerCase() !== "authorization" && key.toLowerCase() !== "cookie") {
            stripped[key] = value;
          }
        }
        activeHeaders = stripped;
      }
      currentUrl = nextUrl;
    }
    throw new Error("Too many redirects while downloading update");
  } finally {
    clearTimeout(timer);
  }
}

async function probeRangeSupport(
  url: URL,
  headers: Record<string, string>,
  knownSize: number | undefined,
  fetchFn: FastFetchFn,
): Promise<{ readonly finalUrl: string; readonly totalBytes: number } | null> {
  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(
      url.href,
      { ...headers, Range: "bytes=0-0" },
      PROBE_TIMEOUT_MS,
      fetchFn,
    );
    void response.body?.cancel?.().catch(() => undefined);
    if (response.status !== 206) {
      return null;
    }
    const contentRange = response.headers.get("content-range") ?? "";
    const match = /bytes\s+0-0\/(\d+)/i.exec(contentRange);
    const totalFromHeader = match ? Number(match[1]) : Number.NaN;
    const totalBytes = Number.isFinite(totalFromHeader)
      ? totalFromHeader
      : knownSize && Number.isFinite(knownSize)
        ? knownSize
        : Number.NaN;
    if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
      return null;
    }
    return { finalUrl, totalBytes };
  } catch {
    return null;
  }
}

async function fetchBlockmapBytes(
  zipUrl: URL,
  headers: Record<string, string>,
  fetchFn: FastFetchFn,
): Promise<Buffer | null> {
  try {
    const blockmapUrl = `${zipUrl.href}.blockmap`;
    const { response } = await fetchWithSafeRedirects(
      blockmapUrl,
      headers,
      PROBE_TIMEOUT_MS,
      fetchFn,
    );
    if (!response.ok) {
      void response.body?.cancel?.().catch(() => undefined);
      return null;
    }
    const buf = Buffer.from(await response.arrayBuffer());
    return parseBlockmap(buf) !== null ? buf : null;
  } catch {
    return null;
  }
}

async function computeFileSha512Base64(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = NodeCrypto.createHash("sha512");
    const stream = NodeFS.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("base64")));
  });
}

async function copySpansFromBase(
  sourcePath: string,
  destHandle: NodeFSP.FileHandle,
  copies: ReadonlyArray<DifferentialCopySpan>,
): Promise<void> {
  if (copies.length === 0) return;
  const srcHandle = await NodeFSP.open(sourcePath, "r");
  const scratch = Buffer.allocUnsafe(COPY_BUFFER_BYTES);
  try {
    for (const span of copies) {
      let remaining = span.length;
      let srcOffset = span.sourceOffset;
      let dstOffset = span.targetOffset;
      while (remaining > 0) {
        const toRead = Math.min(remaining, scratch.length);
        const { bytesRead } = await srcHandle.read(scratch, 0, toRead, srcOffset);
        if (bytesRead <= 0) {
          throw new Error("Unexpected EOF while copying base update blocks");
        }
        await destHandle.write(scratch, 0, bytesRead, dstOffset);
        remaining -= bytesRead;
        srcOffset += bytesRead;
        dstOffset += bytesRead;
      }
    }
  } finally {
    await srcHandle.close();
  }
}

async function downloadRangeChunk(input: {
  readonly url: string;
  readonly fallbackUrl: string;
  readonly headers: Record<string, string>;
  readonly start: number;
  readonly length: number;
  readonly fetchFn: FastFetchFn;
}): Promise<Buffer> {
  const end = input.start + input.length - 1;
  let lastError: unknown;
  let activeUrl = input.url;

  for (let attempt = 1; attempt <= MAX_CHUNK_ATTEMPTS; attempt += 1) {
    try {
      const { response, finalUrl } = await fetchWithSafeRedirects(
        activeUrl,
        { ...input.headers, Range: `bytes=${input.start}-${end}` },
        CHUNK_TIMEOUT_MS,
        input.fetchFn,
      );
      if (response.status !== 206) {
        void response.body?.cancel?.().catch(() => undefined);
        // Signed CDN URL may have expired or rotated; retry once via original release URL.
        if (
          (response.status === 403 || response.status === 404) &&
          activeUrl !== input.fallbackUrl
        ) {
          activeUrl = input.fallbackUrl;
          continue;
        }
        throw new Error(
          `Expected HTTP 206 for range ${input.start}-${end}, got ${response.status}`,
        );
      }
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length !== input.length) {
        throw new Error(
          `Range ${input.start}-${end} returned ${data.length} bytes, expected ${input.length}`,
        );
      }
      activeUrl = finalUrl;
      return data;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_CHUNK_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt * attempt));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Range chunk download failed");
}

async function executeParallelRangeDownloads(input: {
  readonly resolvedUrl: string;
  readonly fallbackUrl: string;
  readonly headers: Record<string, string>;
  readonly spans: ReadonlyArray<DifferentialDownloadSpan>;
  readonly destHandle: NodeFSP.FileHandle;
  readonly totalDownloadBytes: number;
  readonly initialTransferredBytes?: number;
  readonly concurrency: number;
  readonly fetchFn: FastFetchFn;
  readonly onChunkComplete?: ((span: DifferentialDownloadSpan) => Promise<void>) | undefined;
  readonly onProgress?: ((progress: FastDownloadProgress) => void) | undefined;
}): Promise<number> {
  const queue = [...input.spans];
  let cursor = 0;
  let downloadedNow = 0;
  let transferred = input.initialTransferredBytes ?? 0;
  let lastEmitAt = 0;
  let lastTransferred = transferred;
  const startedAt = Date.now();

  const emitProgress = (force = false) => {
    if (!input.onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmitAt < PROGRESS_INTERVAL_MS) return;
    const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
    const delta = transferred - lastTransferred;
    lastTransferred = transferred;
    lastEmitAt = now;
    const rawPercent =
      input.totalDownloadBytes > 0 ? (transferred / input.totalDownloadBytes) * 100 : 100;
    input.onProgress({
      // Cap at 99.5 until full sha512 verification finishes.
      percent: Math.min(99.5, rawPercent),
      transferred,
      total: input.totalDownloadBytes,
      bytesPerSecond: Math.round(downloadedNow / elapsedSec),
      delta,
    });
  };

  emitProgress(true);
  if (queue.length === 0) return 0;

  const workerCount = Math.max(1, Math.min(input.concurrency, queue.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor;
      if (index >= queue.length) return;
      cursor += 1;
      const span = queue[index]!;
      const chunk = await downloadRangeChunk({
        url: input.resolvedUrl,
        fallbackUrl: input.fallbackUrl,
        headers: input.headers,
        start: span.targetOffset,
        length: span.length,
        fetchFn: input.fetchFn,
      });
      await input.destHandle.write(chunk, 0, chunk.length, span.targetOffset);
      if (input.onChunkComplete) {
        await input.onChunkComplete(span);
      }
      downloadedNow += chunk.length;
      transferred += chunk.length;
      emitProgress(false);
    }
  });

  await Promise.all(workers);
  emitProgress(true);
  return downloadedNow;
}

function partialReleaseKey(sha512: string): string {
  return NodeCrypto.createHash("sha256").update(sha512).digest("hex").slice(0, 24);
}

async function readResumeState(statePath: string): Promise<PersistedResumeState | null> {
  try {
    const raw = await NodeFSP.readFile(statePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedResumeState>;
    if (
      !parsed ||
      typeof parsed.sha512 !== "string" ||
      typeof parsed.totalBytes !== "number" ||
      (parsed.strategy !== "delta" && parsed.strategy !== "parallel") ||
      (parsed.baseFingerprint !== null && typeof parsed.baseFingerprint !== "string") ||
      typeof parsed.copiesDone !== "boolean" ||
      !Array.isArray(parsed.completedRanges)
    ) {
      return null;
    }
    const completedRanges: Array<readonly [number, number]> = [];
    for (const entry of parsed.completedRanges) {
      if (
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "number" &&
        typeof entry[1] === "number" &&
        Number.isInteger(entry[0]) &&
        Number.isInteger(entry[1]) &&
        entry[0] >= 0 &&
        entry[1] > 0
      ) {
        completedRanges.push([entry[0], entry[1]]);
      }
    }
    return {
      sha512: parsed.sha512,
      totalBytes: parsed.totalBytes,
      strategy: parsed.strategy,
      baseFingerprint: parsed.baseFingerprint,
      copiesDone: parsed.copiesDone,
      completedRanges,
    };
  } catch {
    return null;
  }
}

async function writeResumeStateAtomic(
  statePath: string,
  state: PersistedResumeState,
): Promise<void> {
  const tmpPath = `${statePath}.tmp`;
  await NodeFSP.writeFile(tmpPath, JSON.stringify(state));
  await NodeFSP.rename(tmpPath, statePath);
}

async function pruneStalePartials(partialRoot: string, activeKey: string): Promise<void> {
  try {
    const entries = await NodeFSP.readdir(partialRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name !== activeKey) {
        await NodeFSP.rm(NodePath.join(partialRoot, entry.name), {
          recursive: true,
          force: true,
        }).catch(() => undefined);
      }
    }
  } catch {
    // No partial directory yet.
  }
}

/**
 * Fast macOS zip downloader (`.blockmap` reuse + 6-way Range + persistent resume + sha512 verify).
 * Returns `null` when unavailable so caller falls back cleanly to `electron-updater`.
 */
export async function downloadMacZipFast(input: {
  readonly url: URL;
  readonly destPath: string;
  readonly baseDir: string;
  readonly sha512: string;
  readonly knownSize?: number | undefined;
  readonly headers?: NodeHttp.OutgoingHttpHeaders | undefined;
  readonly fetchFn: FastFetchFn;
  readonly onProgress?: ((progress: FastDownloadProgress) => void) | undefined;
  readonly concurrency?: number | undefined;
  readonly chunkBytes?: number | undefined;
  readonly minParallelBytes?: number | undefined;
}): Promise<FastDownloadResult | null> {
  const headers = normalizeHeaders(input.headers);
  const concurrency = input.concurrency ?? DEFAULT_CONCURRENCY;
  const chunkBytes = input.chunkBytes ?? DEFAULT_CHUNK_BYTES;
  const minParallelBytes = input.minParallelBytes ?? MIN_PARALLEL_BYTES;

  const [probe, newBlockmapBytes] = await Promise.all([
    probeRangeSupport(input.url, headers, input.knownSize, input.fetchFn),
    fetchBlockmapBytes(input.url, headers, input.fetchFn),
  ]);

  if (!probe) {
    return null;
  }

  const totalBytes = probe.totalBytes;
  const newBlockmap = newBlockmapBytes ? parseBlockmap(newBlockmapBytes) : null;

  // Attempt Tier 1: .blockmap differential reuse from previously installed zip.
  let deltaPlan: DifferentialPlan | null = null;
  let baseFingerprint: string | null = null;
  const prevZipPath = NodePath.join(input.baseDir, "prev.zip");
  const prevBlockmapPath = NodePath.join(input.baseDir, "prev.blockmap");

  if (newBlockmap && blockmapTotalSize(newBlockmap) === totalBytes) {
    try {
      const [prevZipStat, prevBlockmapRaw] = await Promise.all([
        NodeFSP.stat(prevZipPath),
        NodeFSP.readFile(prevBlockmapPath),
      ]);
      const oldBlockmap = parseBlockmap(prevBlockmapRaw);
      if (oldBlockmap && blockmapTotalSize(oldBlockmap) === prevZipStat.size) {
        const candidate = planDifferentialDownload(oldBlockmap, newBlockmap, {
          maxChunkBytes: chunkBytes,
        });
        if (
          candidate &&
          candidate.totalBytes === totalBytes &&
          candidate.reusedBytes > 0 &&
          candidate.downloadBytes < totalBytes * MAX_DELTA_DOWNLOAD_RATIO
        ) {
          deltaPlan = candidate;
          baseFingerprint = `${prevZipStat.size}:${Math.trunc(prevZipStat.mtimeMs)}`;
        }
      }
    } catch {
      // No usable base archive yet; proceed to full parallel download.
    }
  }

  if (!deltaPlan && totalBytes < minParallelBytes) {
    return null;
  }

  const strategy: "delta" | "parallel" = deltaPlan ? "delta" : "parallel";
  const allSpans = deltaPlan ? deltaPlan.downloads : splitDownloadSpan(0, totalBytes, chunkBytes);
  const plannedDownloadBytes = deltaPlan ? deltaPlan.downloadBytes : totalBytes;

  const partialRoot = NodePath.join(input.baseDir, "partial");
  const releaseKey = partialReleaseKey(input.sha512);
  const partialDir = NodePath.join(partialRoot, releaseKey);
  const partPath = NodePath.join(partialDir, "archive.part");
  const resumeStatePath = NodePath.join(partialDir, "resume.json");

  await NodeFSP.mkdir(partialDir, { recursive: true, mode: 0o700 });
  await pruneStalePartials(partialRoot, releaseKey);

  // Resume an interrupted download for the exact same release/base if the preallocated file matches.
  let canResume = false;
  let copiesDone = false;
  const completedKeys = new Set<string>();
  const completedRanges: Array<readonly [number, number]> = [];

  const saved = await readResumeState(resumeStatePath);
  if (
    saved &&
    saved.sha512 === input.sha512 &&
    saved.totalBytes === totalBytes &&
    saved.strategy === strategy &&
    saved.baseFingerprint === baseFingerprint
  ) {
    try {
      const stat = await NodeFSP.stat(partPath);
      if (stat.size === totalBytes) {
        canResume = true;
        copiesDone = saved.copiesDone;
        for (const range of saved.completedRanges) {
          completedKeys.add(`${range[0]}:${range[1]}`);
          completedRanges.push(range);
        }
      }
    } catch {
      canResume = false;
    }
  }

  const remainingSpans = canResume
    ? allSpans.filter((span) => !completedKeys.has(`${span.targetOffset}:${span.length}`))
    : allSpans;
  const resumedBytes = canResume
    ? allSpans.reduce(
        (sum, span) =>
          completedKeys.has(`${span.targetOffset}:${span.length}`) ? sum + span.length : sum,
        0,
      )
    : 0;

  let persistChain = Promise.resolve();
  const persistState = (nextCopiesDone: boolean): Promise<void> => {
    const snapshot: PersistedResumeState = {
      sha512: input.sha512,
      totalBytes,
      strategy,
      baseFingerprint,
      copiesDone: nextCopiesDone,
      completedRanges: [...completedRanges],
    };
    persistChain = persistChain
      .catch(() => undefined)
      .then(() => writeResumeStateAtomic(resumeStatePath, snapshot));
    return persistChain;
  };

  let destHandle: NodeFSP.FileHandle | null = null;
  try {
    destHandle = await NodeFSP.open(partPath, canResume ? "r+" : "w");
    if (!canResume) {
      await destHandle.truncate(totalBytes);
      completedKeys.clear();
      completedRanges.length = 0;
      copiesDone = false;
      await persistState(false);
    }

    if (deltaPlan && !copiesDone) {
      await copySpansFromBase(prevZipPath, destHandle, deltaPlan.copies);
      copiesDone = true;
      await persistState(true);
    }

    const downloadedNow = await executeParallelRangeDownloads({
      resolvedUrl: probe.finalUrl,
      fallbackUrl: input.url.href,
      headers,
      spans: remainingSpans,
      destHandle,
      totalDownloadBytes: plannedDownloadBytes,
      initialTransferredBytes: resumedBytes,
      concurrency,
      fetchFn: input.fetchFn,
      onChunkComplete: async (span) => {
        const key = `${span.targetOffset}:${span.length}`;
        if (!completedKeys.has(key)) {
          completedKeys.add(key);
          completedRanges.push([span.targetOffset, span.length]);
          await persistState(copiesDone);
        }
      },
      onProgress: input.onProgress,
    });

    await persistChain;
    await destHandle.close();
    destHandle = null;

    const actualSha512 = await computeFileSha512Base64(partPath);
    if (actualSha512 !== input.sha512) {
      // Discard corrupted partial completely so the next attempt starts clean.
      await NodeFSP.rm(partialDir, { recursive: true, force: true }).catch(() => undefined);
      throw new Error("Fast download sha512 mismatch");
    }

    await NodeFSP.mkdir(NodePath.dirname(input.destPath), { recursive: true, mode: 0o700 });
    await NodeFSP.rename(partPath, input.destPath);
    await NodeFSP.rm(partialDir, { recursive: true, force: true }).catch(() => undefined);
    input.onProgress?.({
      percent: 100,
      transferred: plannedDownloadBytes,
      total: plannedDownloadBytes,
      bytesPerSecond: 0,
      delta: 0,
    });

    return {
      strategy,
      totalBytes,
      reusedBytes: deltaPlan ? deltaPlan.reusedBytes : 0,
      resumedBytes,
      downloadedBytes: downloadedNow,
      blockmapBytes: newBlockmapBytes,
    };
  } catch (error) {
    if (destHandle) {
      await destHandle.close().catch(() => undefined);
    }
    // Keep partialDir on transient network interruptions so the next attempt/restart resumes.
    throw error;
  }
}

/**
 * Retains the just-verified archive and its blockmap in a dedicated sibling cache so the next
 * macOS update can reuse unchanged blocks via `.blockmap` differential download.
 */
export async function persistDeltaBase(input: {
  readonly baseDir: string;
  readonly zipPath: string;
  readonly blockmapBytes: Buffer;
  readonly version: string;
  readonly sha512: string;
}): Promise<void> {
  await NodeFSP.mkdir(input.baseDir, { recursive: true, mode: 0o700 });
  const prevZip = NodePath.join(input.baseDir, "prev.zip");
  const prevBlockmap = NodePath.join(input.baseDir, "prev.blockmap");
  const metaPath = NodePath.join(input.baseDir, "meta.json");
  await NodeFSP.rm(prevZip, { force: true }).catch(() => undefined);
  await NodeFSP.rename(input.zipPath, prevZip);
  await NodeFSP.writeFile(prevBlockmap, input.blockmapBytes);
  await NodeFSP.writeFile(
    metaPath,
    JSON.stringify({ version: input.version, sha512: input.sha512 }),
  );
}
