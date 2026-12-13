// oxlint-disable effecttsgo/node-builtin-import -- Low-level process/undici fetch dispatcher setup runs at CLI startup before the Effect graph loads.
import * as NodeChildProcess from "node:child_process";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";

import type * as Undici from "undici";

const requireUndici = NodeModule.createRequire(import.meta.url);

export interface SystemProxyConfig {
  readonly httpProxy: string | undefined;
  readonly httpsProxy: string | undefined;
  readonly noProxy: ReadonlyArray<string>;
}

export const EMPTY_PROXY_CONFIG: SystemProxyConfig = {
  httpProxy: undefined,
  httpsProxy: undefined,
  noProxy: [],
};

const SUPPORTED_PROXY_PROTOCOLS = new Set(["http:", "https:", "socks5:", "socks:"]);
const DEFAULT_OS_PROXY_TTL_MS = 10_000;
const OS_PROXY_SYNC_TIMEOUT_MS = 400;
const OS_PROXY_ASYNC_TIMEOUT_MS = 1_500;

function formatHostPort(host: string, port: string | undefined): string {
  const trimmedHost = host.trim().replace(/^\[|\]$/g, "");
  const formattedHost = trimmedHost.includes(":") ? `[${trimmedHost}]` : trimmedHost;
  const parsedPort = port ? Number.parseInt(port.trim(), 10) : Number.NaN;
  if (Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
    return `${formattedHost}:${parsedPort}`;
  }
  return formattedHost;
}

export function normalizeProxyUrl(
  raw: string | undefined,
  defaultProtocol: "http:" | "socks5:" = "http:",
): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;

  let candidate = trimmed;
  if (/^socks5h:\/\//i.test(candidate)) {
    // undici's Socks5ProxyAgent forwards hostnames to the proxy (remote DNS), matching socks5h.
    candidate = `socks5://${candidate.slice("socks5h://".length)}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `${defaultProtocol}//${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return undefined;
  }

  if (!SUPPORTED_PROXY_PROTOCOLS.has(parsed.protocol) || !parsed.hostname) {
    return undefined;
  }
  return parsed.toString();
}

function splitNoProxyList(raw: string | undefined, separator: RegExp): Array<string> {
  if (!raw) return [];
  return raw
    .split(separator)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/** Parses `scutil --proxy` output on macOS into normalized HTTP/HTTPS/SOCKS proxy settings. */
export function parseMacOsScutilProxyOutput(stdout: string): SystemProxyConfig {
  const scalars = new Map<string, string>();
  const exceptions: Array<string> = [];
  let inExceptionsList = false;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;

    if (inExceptionsList) {
      if (line === "}") {
        inExceptionsList = false;
        continue;
      }
      const itemMatch = /^\d+\s*:\s*(.+)$/.exec(line);
      if (itemMatch?.[1]) {
        const value = itemMatch[1].trim();
        if (value.length > 0) exceptions.push(value);
      }
      continue;
    }

    if (/^ExceptionsList\s*:\s*<array>\s*\{$/i.test(line)) {
      inExceptionsList = true;
      continue;
    }

    const kvMatch = /^([A-Za-z0-9_]+)\s*:\s*(.+)$/.exec(line);
    if (kvMatch?.[1] && kvMatch[2] !== undefined) {
      scalars.set(kvMatch[1], kvMatch[2].trim());
    }
  }

  const httpEnabled = scalars.get("HTTPEnable") === "1";
  const httpsEnabled = scalars.get("HTTPSEnable") === "1";
  const socksEnabled = scalars.get("SOCKSEnable") === "1";

  const httpRaw = httpEnabled ? scalars.get("HTTPProxy") : undefined;
  const httpsRaw = httpsEnabled ? scalars.get("HTTPSProxy") : undefined;
  const socksRaw = socksEnabled ? scalars.get("SOCKSProxy") : undefined;

  const directHttp = httpRaw
    ? normalizeProxyUrl(formatHostPort(httpRaw, scalars.get("HTTPPort")), "http:")
    : undefined;
  const directHttps = httpsRaw
    ? normalizeProxyUrl(formatHostPort(httpsRaw, scalars.get("HTTPSPort")), "http:")
    : undefined;
  const socksProxy = socksRaw
    ? normalizeProxyUrl(formatHostPort(socksRaw, scalars.get("SOCKSPort")), "socks5:")
    : undefined;

  return {
    httpProxy: directHttp ?? socksProxy,
    httpsProxy: directHttps ?? socksProxy ?? directHttp,
    noProxy: exceptions,
  };
}

/** Parses `reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"`. */
export function parseWindowsRegProxyOutput(stdout: string): SystemProxyConfig {
  let enabled = false;
  let proxyServer: string | undefined;
  let proxyOverride: string | undefined;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_]+)\s+REG_[A-Z_]+\s+(.+?)\s*$/.exec(rawLine);
    if (!match?.[1] || !match[2]) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === "proxyenable") {
      enabled = value === "0x1" || value === "1";
    } else if (key === "proxyserver") {
      proxyServer = value;
    } else if (key === "proxyoverride") {
      proxyOverride = value;
    }
  }

  if (!enabled || !proxyServer) {
    return EMPTY_PROXY_CONFIG;
  }

  let httpProxy: string | undefined;
  let httpsProxy: string | undefined;
  let socksProxy: string | undefined;

  if (proxyServer.includes("=")) {
    for (const part of proxyServer.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const scheme = part.slice(0, idx).trim().toLowerCase();
      const target = part.slice(idx + 1).trim();
      if (scheme === "http") {
        httpProxy = normalizeProxyUrl(target, "http:");
      } else if (scheme === "https") {
        httpsProxy = normalizeProxyUrl(target, "http:");
      } else if (scheme === "socks" || scheme === "socks5") {
        socksProxy = normalizeProxyUrl(target, "socks5:");
      }
    }
  } else {
    const single = normalizeProxyUrl(proxyServer, "http:");
    httpProxy = single;
    httpsProxy = single;
  }

  return {
    httpProxy: httpProxy ?? socksProxy,
    httpsProxy: httpsProxy ?? httpProxy ?? socksProxy,
    noProxy: splitNoProxyList(proxyOverride, /[;,\s]+/),
  };
}

export function readEnvProxyConfig(env: NodeJS.ProcessEnv): SystemProxyConfig {
  const envHttp = normalizeProxyUrl(env.http_proxy ?? env.HTTP_PROXY, "http:");
  const envHttps = normalizeProxyUrl(env.https_proxy ?? env.HTTPS_PROXY, "http:");
  const envAll = normalizeProxyUrl(env.all_proxy ?? env.ALL_PROXY, "http:");
  const noProxy = splitNoProxyList(env.no_proxy ?? env.NO_PROXY, /[,\s]+/);

  return {
    httpProxy: envHttp ?? envAll,
    httpsProxy: envHttps ?? envAll,
    noProxy,
  };
}

export function mergeProxyConfigs(
  envConfig: SystemProxyConfig,
  osConfig: SystemProxyConfig,
): SystemProxyConfig {
  const noProxySet = new Set<string>([...osConfig.noProxy, ...envConfig.noProxy]);
  return {
    httpProxy: envConfig.httpProxy ?? osConfig.httpProxy,
    httpsProxy: envConfig.httpsProxy ?? osConfig.httpsProxy,
    noProxy: [...noProxySet],
  };
}

function proxyConfigsEqual(a: SystemProxyConfig, b: SystemProxyConfig): boolean {
  if (a.httpProxy !== b.httpProxy || a.httpsProxy !== b.httpsProxy) return false;
  if (a.noProxy.length !== b.noProxy.length) return false;
  for (let i = 0; i < a.noProxy.length; i += 1) {
    if (a.noProxy[i] !== b.noProxy[i]) return false;
  }
  return true;
}

function normalizeHostname(raw: string): string {
  let host = raw
    .trim()
    .replace(/^\[(.+)\]$/, "$1")
    .toLowerCase();
  if (host.length > 1 && host.endsWith(".")) {
    host = host.slice(0, -1);
  }
  return host;
}

/** Loopback and link-local hosts must always connect directly so local services never hit a proxy. */
export function isAlwaysBypassHost(rawHostname: string): boolean {
  const host = normalizeHostname(rawHostname);
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::" ||
    host.endsWith(".local")
  ) {
    return true;
  }
  if (NodeNet.isIPv4(host) && host.startsWith("127.")) {
    return true;
  }
  return false;
}

function ipv4ToUint32(ip: string): number | null {
  if (!NodeNet.isIPv4(ip)) return null;
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const octet = Number.parseInt(part, 10);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

function matchesIpv4Cidr(hostname: string, cidr: string): boolean {
  const slashIndex = cidr.indexOf("/");
  if (slashIndex <= 0) return false;
  const baseIp = cidr.slice(0, slashIndex);
  const prefixLength = Number.parseInt(cidr.slice(slashIndex + 1), 10);
  if (!Number.isInteger(prefixLength) || prefixLength < 0 || prefixLength > 32) return false;
  const hostInt = ipv4ToUint32(hostname);
  const baseInt = ipv4ToUint32(baseIp);
  if (hostInt === null || baseInt === null) return false;
  if (prefixLength === 0) return true;
  const mask = (0xffffffff << (32 - prefixLength)) >>> 0;
  return (hostInt & mask) === (baseInt & mask);
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function matchesGlobPattern(hostname: string, pattern: string): boolean {
  const collapsed = pattern.replace(/\*+/g, "*");
  const regexSource = `^${collapsed.split("*").map(escapeRegexLiteral).join(".*")}$`;
  return new RegExp(regexSource, "i").test(hostname);
}

function parseBypassPattern(raw: string): { readonly hostPattern: string; readonly port: number } {
  const entry = raw.trim();
  const ipv6WithPort = /^\[(.+)\]:(\d+)$/.exec(entry);
  if (ipv6WithPort?.[1] && ipv6WithPort[2]) {
    return {
      hostPattern: normalizeHostname(ipv6WithPort[1]),
      port: Number.parseInt(ipv6WithPort[2], 10),
    };
  }
  const unbracketed = entry.replace(/^\[(.+)\]$/, "$1");
  const colonCount = (unbracketed.match(/:/g) ?? []).length;
  if (colonCount === 1) {
    const split = /^(.+):(\d+)$/.exec(unbracketed);
    if (split?.[1] && split[2]) {
      return {
        hostPattern: normalizeHostname(split[1]),
        port: Number.parseInt(split[2], 10),
      };
    }
  }
  return { hostPattern: normalizeHostname(unbracketed), port: 0 };
}

export function shouldBypassProxy(url: URL, noProxy: ReadonlyArray<string>): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return true;
  const hostname = normalizeHostname(url.hostname);
  if (!hostname || isAlwaysBypassHost(hostname)) return true;
  if (noProxy.length === 0) return false;

  const targetPort = Number.parseInt(url.port, 10) || (url.protocol === "https:" ? 443 : 80);

  for (const rawEntry of noProxy) {
    const trimmed = rawEntry.trim();
    if (!trimmed) continue;

    if (trimmed === "*") return true;
    if (trimmed.toLowerCase() === "<local>") {
      if (!hostname.includes(".") && !hostname.includes(":")) return true;
      continue;
    }

    const { hostPattern, port } = parseBypassPattern(trimmed);
    if (!hostPattern) continue;
    if (port > 0 && port !== targetPort) continue;

    if (hostPattern === "*") return true;

    if (hostPattern.includes("/")) {
      if (matchesIpv4Cidr(hostname, hostPattern)) return true;
      continue;
    }

    if (hostPattern.includes("*")) {
      if (hostPattern.startsWith("*.")) {
        const suffix = hostPattern.slice(2);
        if (suffix && (hostname === suffix || hostname.endsWith(`.${suffix}`))) return true;
      }
      if (matchesGlobPattern(hostname, hostPattern)) return true;
      continue;
    }

    const bare = hostPattern.startsWith(".") ? hostPattern.slice(1) : hostPattern;
    if (bare && (hostname === bare || hostname.endsWith(`.${bare}`))) {
      return true;
    }
  }

  return false;
}

function readOsProxyConfigSync(platform: NodeJS.Platform): SystemProxyConfig {
  try {
    if (platform === "darwin") {
      const stdout = NodeChildProcess.execFileSync("/usr/sbin/scutil", ["--proxy"], {
        encoding: "utf8",
        timeout: OS_PROXY_SYNC_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "ignore"],
      });
      return parseMacOsScutilProxyOutput(stdout);
    }
    if (platform === "win32") {
      const stdout = NodeChildProcess.execFileSync(
        "reg",
        ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
        {
          encoding: "utf8",
          timeout: OS_PROXY_SYNC_TIMEOUT_MS,
          stdio: ["ignore", "pipe", "ignore"],
        },
      );
      return parseWindowsRegProxyOutput(stdout);
    }
  } catch {
    // Missing OS proxy tooling or sandboxed execution falls back cleanly to direct connections.
  }
  return EMPTY_PROXY_CONFIG;
}

function readOsProxyConfigAsync(platform: NodeJS.Platform): Promise<SystemProxyConfig> {
  return new Promise((resolve) => {
    if (platform === "darwin") {
      NodeChildProcess.execFile(
        "/usr/sbin/scutil",
        ["--proxy"],
        { encoding: "utf8", timeout: OS_PROXY_ASYNC_TIMEOUT_MS },
        (error, stdout) => {
          resolve(error ? EMPTY_PROXY_CONFIG : parseMacOsScutilProxyOutput(stdout));
        },
      );
      return;
    }
    if (platform === "win32") {
      NodeChildProcess.execFile(
        "reg",
        ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
        { encoding: "utf8", timeout: OS_PROXY_ASYNC_TIMEOUT_MS },
        (error, stdout) => {
          resolve(error ? EMPTY_PROXY_CONFIG : parseWindowsRegProxyOutput(stdout));
        },
      );
      return;
    }
    resolve(EMPTY_PROXY_CONFIG);
  });
}

function isSystemProxyDisabled(env: NodeJS.ProcessEnv): boolean {
  const flag = env.EVIE_DISABLE_SYSTEM_PROXY ?? env.T3CODE_DISABLE_SYSTEM_PROXY;
  return flag === "1" || flag?.toLowerCase() === "true";
}

function toOriginUrl(origin: string | URL | undefined): URL | null {
  if (!origin) return null;
  if (origin instanceof URL) return origin;
  try {
    return new URL(origin);
  } catch {
    return null;
  }
}

export interface SystemProxyDispatcherController {
  readonly dispatcher: Undici.Dispatcher;
  readonly refreshOsProxy: () => Promise<boolean>;
  readonly getEffectiveConfig: () => SystemProxyConfig;
  readonly warmup: () => void;
}

export interface CreateSystemProxyDispatcherOptions {
  readonly undici?: typeof Undici | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly getEnv?: (() => NodeJS.ProcessEnv) | undefined;
  readonly now?: (() => number) | undefined;
  readonly ttlMs?: number | undefined;
  readonly readOsProxySync?: ((platform: NodeJS.Platform) => SystemProxyConfig) | undefined;
  readonly readOsProxyAsync?:
    | ((platform: NodeJS.Platform) => Promise<SystemProxyConfig>)
    | undefined;
  readonly createDirectAgent?: (() => Undici.Dispatcher) | undefined;
  readonly createProxyAgent?: ((uri: string) => Undici.Dispatcher) | undefined;
}

export function createSystemProxyDispatcher(
  options: CreateSystemProxyDispatcherOptions = {},
): SystemProxyDispatcherController {
  const undici = options.undici ?? (requireUndici("undici") as typeof Undici);
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Default runtime access for process-level global fetch dispatcher.
  const platform = options.platform ?? process.platform;
  const getEnv = options.getEnv ?? (() => process.env);
  const now = options.now ?? (() => performance.now());
  const ttlMs = options.ttlMs ?? DEFAULT_OS_PROXY_TTL_MS;
  const readSync = options.readOsProxySync ?? readOsProxyConfigSync;
  const readAsync = options.readOsProxyAsync ?? readOsProxyConfigAsync;

  const directAgent = options.createDirectAgent?.() ?? new undici.Agent({ allowH2: false });
  const buildProxyAgent =
    options.createProxyAgent ??
    ((uri: string) =>
      new undici.ProxyAgent({
        uri,
        allowH2: false,
        clientFactory: (origin, poolOpts) =>
          new undici.Pool(origin, { ...poolOpts, allowH2: false }),
      }));

  const proxyAgents = new Map<string, Undici.Dispatcher>();
  let cachedOsProxy: { readonly config: SystemProxyConfig; readonly fetchedAt: number } | null =
    null;
  let inFlightRefresh: Promise<SystemProxyConfig> | null = null;

  const pruneUnusedProxyAgents = (activeConfig: SystemProxyConfig) => {
    const activeUris = new Set(
      [activeConfig.httpProxy, activeConfig.httpsProxy].filter(
        (uri): uri is string => typeof uri === "string" && uri.length > 0,
      ),
    );
    for (const [uri, agent] of proxyAgents) {
      if (activeUris.has(uri)) continue;
      proxyAgents.delete(uri);
      void Promise.resolve(agent.close()).catch(() => {});
    }
  };

  const getProxyAgent = (uri: string): Undici.Dispatcher => {
    const existing = proxyAgents.get(uri);
    if (existing) return existing;
    const created = buildProxyAgent(uri);
    proxyAgents.set(uri, created);
    return created;
  };

  const triggerAsyncRefresh = (): Promise<SystemProxyConfig> => {
    if (inFlightRefresh) return inFlightRefresh;
    inFlightRefresh = readAsync(platform)
      .then((nextConfig) => {
        cachedOsProxy = { config: nextConfig, fetchedAt: now() };
        pruneUnusedProxyAgents(mergeProxyConfigs(readEnvProxyConfig(getEnv()), nextConfig));
        return nextConfig;
      })
      .catch(() => cachedOsProxy?.config ?? EMPTY_PROXY_CONFIG)
      .finally(() => {
        inFlightRefresh = null;
      });
    return inFlightRefresh;
  };

  const getEffectiveConfig = (): SystemProxyConfig => {
    const env = getEnv();
    const envConfig = readEnvProxyConfig(env);
    if (isSystemProxyDisabled(env) || (envConfig.httpProxy && envConfig.httpsProxy)) {
      return envConfig;
    }

    const currentTime = now();
    if (cachedOsProxy === null) {
      cachedOsProxy = { config: readSync(platform), fetchedAt: currentTime };
    } else if (currentTime - cachedOsProxy.fetchedAt >= ttlMs) {
      void triggerAsyncRefresh();
    }

    return mergeProxyConfigs(envConfig, cachedOsProxy.config);
  };

  const refreshOsProxy = async (): Promise<boolean> => {
    const env = getEnv();
    const envConfig = readEnvProxyConfig(env);
    const previous = cachedOsProxy ? mergeProxyConfigs(envConfig, cachedOsProxy.config) : envConfig;

    if (isSystemProxyDisabled(env)) {
      cachedOsProxy = { config: EMPTY_PROXY_CONFIG, fetchedAt: now() };
      pruneUnusedProxyAgents(envConfig);
      return !proxyConfigsEqual(previous, envConfig);
    }

    const freshOs = await readAsync(platform).catch(() => EMPTY_PROXY_CONFIG);
    cachedOsProxy = { config: freshOs, fetchedAt: now() };
    const next = mergeProxyConfigs(envConfig, freshOs);
    pruneUnusedProxyAgents(next);
    return !proxyConfigsEqual(previous, next);
  };

  class SystemProxyFetchDispatcher extends undici.Dispatcher {
    override dispatch(
      opts: Undici.Dispatcher.DispatchOptions,
      handler: Undici.Dispatcher.DispatchHandler,
    ): boolean {
      const originUrl = toOriginUrl(opts.origin);
      if (!originUrl || isAlwaysBypassHost(originUrl.hostname)) {
        return directAgent.dispatch(opts, handler);
      }

      const config = getEffectiveConfig();
      const proxyUri = originUrl.protocol === "https:" ? config.httpsProxy : config.httpProxy;
      if (!proxyUri || shouldBypassProxy(originUrl, config.noProxy)) {
        return directAgent.dispatch(opts, handler);
      }

      return getProxyAgent(proxyUri).dispatch(opts, handler);
    }

    override close(): Promise<void>;
    override close(callback: () => void): void;
    override close(callback?: () => void): Promise<void> | void {
      const closing = Promise.all([
        directAgent.close(),
        ...[...proxyAgents.values()].map((agent) => agent.close()),
      ]).then(() => {
        proxyAgents.clear();
      });
      if (callback) {
        void closing.finally(callback);
        return;
      }
      return closing;
    }

    override destroy(): Promise<void>;
    override destroy(err: Error | null): Promise<void>;
    override destroy(callback: () => void): void;
    override destroy(err: Error | null, callback: () => void): void;
    override destroy(
      errOrCallback?: Error | null | (() => void),
      maybeCallback?: () => void,
    ): Promise<void> | void {
      const err = typeof errOrCallback === "function" ? null : (errOrCallback ?? null);
      const callback = typeof errOrCallback === "function" ? errOrCallback : maybeCallback;
      const destroying = Promise.all([
        directAgent.destroy(err),
        ...[...proxyAgents.values()].map((agent) => agent.destroy(err)),
      ]).then(() => {
        proxyAgents.clear();
      });
      if (callback) {
        void destroying.finally(callback);
        return;
      }
      return destroying;
    }
  }

  return {
    dispatcher: new SystemProxyFetchDispatcher(),
    refreshOsProxy,
    getEffectiveConfig,
    warmup: () => {
      const env = getEnv();
      const envConfig = readEnvProxyConfig(env);
      if (!isSystemProxyDisabled(env) && (!envConfig.httpProxy || !envConfig.httpsProxy)) {
        void triggerAsyncRefresh();
      }
    },
  };
}

let activeController: SystemProxyDispatcherController | null = null;

/**
 * Installs a process-wide undici dispatcher that respects environment proxy variables as well as
 * macOS/Windows system proxy settings while keeping outbound fetch on HTTP/1.1.
 */
export function installSystemProxyFetchDispatcher(): boolean {
  if (isSystemProxyDisabled(process.env)) return false;
  if (activeController !== null) return true;

  try {
    const undici = requireUndici("undici") as typeof Undici;
    const controller = createSystemProxyDispatcher({ undici });
    undici.setGlobalDispatcher(controller.dispatcher);
    controller.warmup();
    activeController = controller;
    return true;
  } catch {
    return false;
  }
}

/**
 * Forces an immediate refresh of the cached OS system proxy settings (e.g., after a transport
 * failure). Returns true when the effective proxy configuration changed since the last dispatch.
 */
export async function refreshSystemProxyConfig(): Promise<boolean> {
  if (activeController === null) return false;
  return activeController.refreshOsProxy();
}
