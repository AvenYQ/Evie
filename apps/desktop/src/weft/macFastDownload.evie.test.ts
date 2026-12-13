// oxlint-disable effecttsgo/node-builtin-import -- Tests real blockmap assembly and concurrent HTTP Range downloads on temp files.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  downloadMacZipFast,
  parseBlockmap,
  persistDeltaBase,
  planDifferentialDownload,
  type FastFetchFn,
} from "./macFastDownload.ts";

function buildBlockmapGzip(buffer: Buffer, blockSize: number): Buffer {
  const checksums: string[] = [];
  const sizes: number[] = [];
  for (let offset = 0; offset < buffer.length; offset += blockSize) {
    const slice = buffer.subarray(offset, Math.min(offset + blockSize, buffer.length));
    checksums.push(NodeCrypto.createHash("sha256").update(slice).digest("base64").slice(0, 24));
    sizes.push(slice.length);
  }
  return NodeZlib.gzipSync(
    JSON.stringify({
      version: "2",
      files: [{ name: "file", offset: 0, checksums, sizes }],
    }),
  );
}

function makeRangeServer(input: {
  readonly zipUrl: string;
  readonly cdnUrl: string;
  readonly archive: Buffer;
  readonly blockmapGzip: Buffer | null;
  readonly corruptOffset?: number;
  readonly failFromOffset?: number;
}): {
  readonly fetchFn: FastFetchFn;
  readonly rangeBytesRequested: () => number;
  readonly rangeRequests: string[];
} {
  let bytesSent = 0;
  const rangeRequests: string[] = [];

  const fetchFn: FastFetchFn = async (url, init) => {
    if (url === `${input.zipUrl}.blockmap`) {
      if (!input.blockmapGzip) return new Response("not found", { status: 404 });
      return new Response(new Uint8Array(input.blockmapGzip), { status: 200 });
    }
    if (url === input.zipUrl) {
      return new Response(null, {
        status: 302,
        headers: { location: input.cdnUrl },
      });
    }
    if (url === input.cdnUrl) {
      const headers = new Headers(init?.headers);
      const range = headers.get("range");
      if (!range) {
        return new Response(new Uint8Array(input.archive), { status: 200 });
      }
      const match = /^bytes=(\d+)-(\d+)$/i.exec(range);
      if (!match) return new Response("bad range", { status: 416 });
      const start = Number(match[1]);
      const end = Math.min(Number(match[2]), input.archive.length - 1);
      if (
        !(start === 0 && end === 0) &&
        input.failFromOffset !== undefined &&
        start >= input.failFromOffset
      ) {
        return new Response("simulated drop", { status: 503 });
      }
      const slice = Buffer.from(input.archive.subarray(start, end + 1));
      if (
        input.corruptOffset !== undefined &&
        input.corruptOffset >= start &&
        input.corruptOffset <= end
      ) {
        slice[input.corruptOffset - start] = (slice[input.corruptOffset - start]! ^ 0xff) & 0xff;
      }
      if (!(start === 0 && end === 0)) {
        bytesSent += slice.length;
        rangeRequests.push(range);
      }
      return new Response(new Uint8Array(slice), {
        status: 206,
        headers: {
          "content-range": `bytes ${start}-${end}/${input.archive.length}`,
          "content-length": String(slice.length),
        },
      });
    }
    return new Response("unexpected url", { status: 404 });
  };

  return { fetchFn, rangeBytesRequested: () => bytesSent, rangeRequests };
}

describe("macFastDownload (.blockmap differential + concurrent Range)", () => {
  let root: string;

  beforeEach(async () => {
    root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "evie-fast-dl-"));
  });

  afterEach(async () => {
    await NodeFSP.rm(root, { recursive: true, force: true });
  });

  it("reuses unchanged blocks from previous release and downloads only changed spans concurrently", async () => {
    const blockSize = 16 * 1024;
    // 20 blocks = 320 KB total; mutate only blocks 3, 4, and 15 (15% changed, 85% reused).
    const blocks = Array.from({ length: 20 }, (_, idx) => {
      const buf = Buffer.alloc(blockSize);
      for (let i = 0; i < buf.length; i += 1) {
        buf[i] = (idx * 31 + i) & 0xff;
      }
      return buf;
    });
    const oldArchive = Buffer.concat(blocks);
    const oldBlockmapGzip = buildBlockmapGzip(oldArchive, blockSize);

    const newBlocks = blocks.map((b, idx) =>
      idx === 3 || idx === 4 || idx === 15 ? Buffer.alloc(blockSize, 0xaa ^ idx) : b,
    );
    const newArchive = Buffer.concat(newBlocks);
    const newBlockmapGzip = buildBlockmapGzip(newArchive, blockSize);
    const newSha512 = NodeCrypto.createHash("sha512").update(newArchive).digest("base64");

    const oldBm = parseBlockmap(oldBlockmapGzip)!;
    const newBm = parseBlockmap(newBlockmapGzip)!;
    const plan = planDifferentialDownload(oldBm, newBm, { maxChunkBytes: 32 * 1024 })!;
    expect(plan.reusedBytes).toBe(17 * blockSize);
    expect(plan.downloadBytes).toBe(3 * blockSize);

    const baseDir = NodePath.join(root, "evie-update-base");
    const seedZip = NodePath.join(root, "seed.zip");
    await NodeFSP.writeFile(seedZip, oldArchive);
    await persistDeltaBase({
      baseDir,
      zipPath: seedZip,
      blockmapBytes: oldBlockmapGzip,
      version: "0.1.14-nightly.1",
      sha512: NodeCrypto.createHash("sha512").update(oldArchive).digest("base64"),
    });

    const zipUrl = "https://github.com/AvenYQ/Evie/releases/download/v2/Evie.zip";
    const cdnUrl = "https://release-assets.githubusercontent.com/assets/Evie.zip";
    const server = makeRangeServer({
      zipUrl,
      cdnUrl,
      archive: newArchive,
      blockmapGzip: newBlockmapGzip,
    });
    const destZip = NodePath.join(root, "update.zip");
    const percents: number[] = [];

    const result = await downloadMacZipFast({
      url: new URL(zipUrl),
      destPath: destZip,
      baseDir,
      sha512: newSha512,
      fetchFn: server.fetchFn,
      concurrency: 4,
      chunkBytes: 32 * 1024,
      minParallelBytes: 64 * 1024,
      onProgress: (p) => percents.push(p.percent),
    });

    expect(result).not.toBeNull();
    expect(result!.strategy).toBe("delta");
    expect(result!.reusedBytes).toBe(17 * blockSize);
    expect(result!.downloadedBytes).toBe(3 * blockSize);
    expect(server.rangeBytesRequested()).toBe(3 * blockSize);
    expect(await NodeFSP.readFile(destZip)).toEqual(newArchive);
    expect(percents[percents.length - 1]).toBe(100);
  });

  it("falls back to parallel chunked Range download when no delta base exists and rejects corrupted sha512", async () => {
    const archive = NodeCrypto.randomBytes(200 * 1024);
    const sha512 = NodeCrypto.createHash("sha512").update(archive).digest("base64");
    const blockmapGzip = buildBlockmapGzip(archive, 32 * 1024);
    const zipUrl = "https://github.com/AvenYQ/Evie/releases/download/v1/Evie.zip";
    const cdnUrl = "https://release-assets.githubusercontent.com/assets/Evie-v1.zip";
    const baseDir = NodePath.join(root, "empty-base");

    const okServer = makeRangeServer({ zipUrl, cdnUrl, archive, blockmapGzip });
    const destZip = NodePath.join(root, "parallel.zip");
    const okResult = await downloadMacZipFast({
      url: new URL(zipUrl),
      destPath: destZip,
      baseDir,
      sha512,
      fetchFn: okServer.fetchFn,
      concurrency: 4,
      chunkBytes: 64 * 1024,
      minParallelBytes: 64 * 1024,
    });
    expect(okResult?.strategy).toBe("parallel");
    expect(okServer.rangeRequests.length).toBe(4);
    expect(await NodeFSP.readFile(destZip)).toEqual(archive);
    expect(okResult?.blockmapBytes).not.toBeNull();

    // Tampered chunk fails sha512 verification and discards the corrupted partial cache.
    const badServer = makeRangeServer({
      zipUrl,
      cdnUrl,
      archive,
      blockmapGzip,
      corruptOffset: 70 * 1024,
    });
    const badDest = NodePath.join(root, "corrupt.zip");
    await expect(
      downloadMacZipFast({
        url: new URL(zipUrl),
        destPath: badDest,
        baseDir,
        sha512,
        fetchFn: badServer.fetchFn,
        concurrency: 4,
        chunkBytes: 64 * 1024,
        minParallelBytes: 64 * 1024,
      }),
    ).rejects.toThrow("sha512 mismatch");
    const partialEntries = await NodeFSP.readdir(NodePath.join(baseDir, "partial")).catch(() => []);
    expect(partialEntries).toEqual([]);
  });

  it("resumes completed chunks across restarts without re-downloading finished ranges", async () => {
    const chunkBytes = 64 * 1024;
    const archive = NodeCrypto.randomBytes(256 * 1024); // 4 chunks
    const sha512 = NodeCrypto.createHash("sha512").update(archive).digest("base64");
    const blockmapGzip = buildBlockmapGzip(archive, 32 * 1024);
    const zipUrl = "https://github.com/AvenYQ/Evie/releases/download/v3/Evie.zip";
    const cdnUrl = "https://release-assets.githubusercontent.com/assets/Evie-v3.zip";
    const baseDir = NodePath.join(root, "resume-base");
    const destZip = NodePath.join(root, "resumed.zip");

    // Attempt 1: chunks 0 & 1 succeed, chunks 2 & 3 fail with 503 (simulated network drop).
    const flakyServer = makeRangeServer({
      zipUrl,
      cdnUrl,
      archive,
      blockmapGzip,
      failFromOffset: 2 * chunkBytes,
    });
    await expect(
      downloadMacZipFast({
        url: new URL(zipUrl),
        destPath: destZip,
        baseDir,
        sha512,
        fetchFn: flakyServer.fetchFn,
        concurrency: 1,
        chunkBytes,
        minParallelBytes: chunkBytes,
      }),
    ).rejects.toThrow("Expected HTTP 206");
    expect(flakyServer.rangeBytesRequested()).toBe(2 * chunkBytes);

    // Attempt 2 (after restart): resumes cleanly and only fetches the remaining 2 chunks.
    const healthyServer = makeRangeServer({ zipUrl, cdnUrl, archive, blockmapGzip });
    const result = await downloadMacZipFast({
      url: new URL(zipUrl),
      destPath: destZip,
      baseDir,
      sha512,
      fetchFn: healthyServer.fetchFn,
      concurrency: 2,
      chunkBytes,
      minParallelBytes: chunkBytes,
    });
    expect(result).not.toBeNull();
    expect(result!.resumedBytes).toBe(2 * chunkBytes);
    expect(result!.downloadedBytes).toBe(2 * chunkBytes);
    expect(healthyServer.rangeBytesRequested()).toBe(2 * chunkBytes);
    expect(await NodeFSP.readFile(destZip)).toEqual(archive);
    const partialAfter = await NodeFSP.readdir(NodePath.join(baseDir, "partial")).catch(() => []);
    expect(partialAfter).toEqual([]);
  });
});
