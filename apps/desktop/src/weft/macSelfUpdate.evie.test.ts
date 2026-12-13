// oxlint-disable effecttsgo/node-builtin-import -- The updater adapter uses real archive files and simulated Electron responses.
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import { CancellationToken } from "electron-updater";
import { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  getPath: vi.fn<() => string>(),
  unpack: vi.fn<(zip: string, target: string) => Promise<void>>(),
}));

vi.mock("electron", () => ({ app: { getPath: mocks.getPath } }));
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: (
    command: string,
    args: string[],
    callback: (error: unknown, output?: string) => void,
  ) => {
    if (command !== "/usr/bin/ditto") throw new Error(`Unexpected command: ${command}`);
    mocks.unpack(args[2]!, args[3]!).then(() => callback(null, ""), callback);
  },
}));

const archive = Buffer.from("complete update archive");
const sha512 = NodeCrypto.createHash("sha512").update(archive).digest("base64");
const url = new URL("https://example.test/Evie-mac.zip");
const partialLength = 8;

interface Reply {
  readonly status: number;
  readonly body?: Buffer;
  readonly range?: string;
  readonly error?: Error;
}

function fakeExecutor(...replies: Reply[]) {
  const ranges: Array<string | undefined> = [];
  const executor = new ElectronHttpExecutor();
  Object.assign(executor, {
    createRequest(
      options: { headers?: { Range?: string } },
      callback: (response: NodeStream.PassThrough) => void,
    ) {
      ranges.push(options.headers?.Range);
      const request = new NodeEvents.EventEmitter();
      return Object.assign(request, {
        abort: () => request.emit("abort"),
        end: () => {
          const reply = replies.shift();
          if (!reply) throw new Error("Unexpected download request");
          const response = Object.assign(new NodeStream.PassThrough(), {
            statusCode: reply.status,
            headers: {
              "content-length": String(reply.body?.length ?? 0),
              "content-range": reply.range,
            },
          });
          request.on("response", callback);
          request.emit("response", response);
          response.write(reply.body ?? Buffer.alloc(0));
          if (reply.error) response.emit("error", reply.error);
          response.end();
        },
      });
    },
  });
  return { executor, ranges };
}

function updater(version: string, httpExecutor: ElectronHttpExecutor) {
  return {
    updateInfoAndProvider: {
      info: { version },
      provider: { resolveFiles: () => [{ url, info: { url: url.href, sha512 } }] },
    },
    httpExecutor,
    computeRequestHeaders: () => ({}),
    emit: vi.fn(),
  };
}

describe("macOS update archive cache", () => {
  let root: string;
  const originalExecPath = process.execPath;
  const version = "1.2.3";

  beforeEach(async () => {
    vi.resetModules();
    root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "evie-update-test-"));
    mocks.getPath.mockReturnValue(root);
    process.execPath = NodePath.join(root, "Evie.app", "Contents", "MacOS", "Evie");
    mocks.unpack.mockReset().mockImplementation(async (zip, target) => {
      expect(await NodeFSP.readFile(zip)).toEqual(archive);
      const contents = NodePath.join(target, "Evie.app", "Contents");
      await NodeFSP.mkdir(contents, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(contents, "Info.plist"),
        `<key>CFBundleShortVersionString</key><string>${version}</string>`,
      );
    });
  });

  afterEach(async () => {
    process.execPath = originalExecPath;
    await NodeFSP.rm(root, { recursive: true, force: true });
  });

  async function leavePartial(targetVersion: string, body: Buffer) {
    const { downloadMacUpdate } = await import("./macSelfUpdate.ts");
    const { executor, ranges } = fakeExecutor({
      status: 200,
      body,
      error: new Error("connection lost"),
    });
    await expect(downloadMacUpdate(updater(targetVersion, executor))).rejects.toThrow(
      "connection lost",
    );
    expect(ranges).toEqual([undefined]);
    const cache = NodePath.join(root, "evie-update");
    const [key] = await NodeFSP.readdir(cache);
    const work = NodePath.join(cache, key!);
    expect(await NodeFSP.readFile(NodePath.join(work, "update.zip"))).toEqual(body);
    return work;
  }

  const suffix: Reply = {
    status: 206,
    body: archive.subarray(partialLength),
    range: `bytes ${partialLength}-${archive.length - 1}/${archive.length}`,
  };

  it("retains a failed partial and resumes with a fresh updater after restart", async () => {
    await leavePartial(version, archive.subarray(0, partialLength));
    vi.resetModules();
    const { downloadMacUpdate } = await import("./macSelfUpdate.ts");
    const { executor, ranges } = fakeExecutor(suffix);
    const next = updater(version, executor);
    await downloadMacUpdate(next);
    expect(ranges).toEqual([`bytes=${partialLength}-`]);
    expect(next.emit).toHaveBeenCalledWith("update-downloaded", { version });
  });

  it("discards a corrupt resumed archive and downloads it again from byte zero", async () => {
    await leavePartial(version, Buffer.alloc(partialLength, 0x78));
    const { downloadMacUpdate } = await import("./macSelfUpdate.ts");
    const { executor, ranges } = fakeExecutor(suffix, { status: 200, body: archive });
    await downloadMacUpdate(updater(version, executor));
    expect(ranges).toEqual([`bytes=${partialLength}-`, undefined]);
    expect(mocks.unpack).toHaveBeenCalledOnce();
  });

  it("overwrites the partial if the server returns a full response", async () => {
    await leavePartial(version, archive.subarray(0, partialLength));
    const { downloadMacUpdate } = await import("./macSelfUpdate.ts");
    const { executor, ranges } = fakeExecutor({ status: 200, body: archive });
    await downloadMacUpdate(updater(version, executor));
    expect(ranges).toEqual([`bytes=${partialLength}-`]);
    expect(mocks.unpack).toHaveBeenCalledOnce();
  });

  it.each([
    { label: "keeps retrying after progress", progressingAttempt: 5, requestCount: 10 },
    { label: "stops after five stalls without progress", progressingAttempt: 0, requestCount: 5 },
  ])("$label", async ({ progressingAttempt, requestCount }) => {
    vi.useFakeTimers();
    try {
      const first = Promise.withResolvers<void>();
      let attempts = 0;
      const executor = Object.assign(new ElectronHttpExecutor(), {
        downloadFrom: async (
          _url: URL,
          destination: string,
          _options: unknown,
          held: { bytes: number },
        ) => {
          attempts++;
          first.resolve();
          if (attempts === progressingAttempt) held.bytes++;
          if (attempts === 10) return destination;
          throw new Error("Request timed out");
        },
      });
      const destination = NodePath.join(root, "test.zip");
      const options = { sha512, resumeExisting: true, cancellationToken: new CancellationToken() };
      const result = executor.download(url, destination, options);
      const outcome = progressingAttempt
        ? expect(result).resolves.toBe(destination)
        : expect(result).rejects.toThrow("Request timed out");
      await first.promise;
      await vi.runAllTimersAsync();
      await outcome;
      expect(attempts).toBe(requestCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it("verifies a complete cached archive when the server answers 416", async () => {
    await leavePartial(version, archive);
    const { downloadMacUpdate } = await import("./macSelfUpdate.ts");
    const { executor, ranges } = fakeExecutor({ status: 416, range: `bytes */${archive.length}` });
    await downloadMacUpdate(updater(version, executor));
    expect(ranges).toEqual([`bytes=${archive.length}-`]);
    expect(mocks.unpack).toHaveBeenCalledOnce();
  });

  it("removes a previous release's cache even if the new download fails", async () => {
    const old = await leavePartial("1.2.2", archive.subarray(0, partialLength));
    const { downloadMacUpdate } = await import("./macSelfUpdate.ts");
    const { executor, ranges } = fakeExecutor({
      status: 200,
      body: archive.subarray(0, partialLength),
      error: new Error("connection lost"),
    });
    await expect(downloadMacUpdate(updater(version, executor))).rejects.toThrow("connection lost");
    expect(ranges).toEqual([undefined]);
    await expect(NodeFSP.stat(old)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await NodeFSP.readdir(NodePath.dirname(old))).toHaveLength(1);
  });
});

it("reconnects after a 15 second window below the minimum throughput", () => {
  vi.useFakeTimers();
  try {
    const request = Object.assign(new NodeEvents.EventEmitter(), { abort: vi.fn() });
    const response = new NodeEvents.EventEmitter();
    const reject = vi.fn();
    new ElectronHttpExecutor().addErrorAndTimeoutHandlers(request, reject, 15_000);
    request.emit("response", response);
    response.emit("data", Buffer.alloc(1024 * 1024));
    vi.advanceTimersByTime(15_000);
    expect(request.abort).not.toHaveBeenCalled();

    for (let elapsed = 0; elapsed < 15_000; elapsed += 1_000) {
      response.emit("data", Buffer.alloc(20 * 1024));
      vi.advanceTimersByTime(1_000);
    }
    expect(request.abort).toHaveBeenCalledOnce();
    expect(reject).toHaveBeenCalledWith(new Error("Request timed out"));
  } finally {
    vi.useRealTimers();
  }
});
