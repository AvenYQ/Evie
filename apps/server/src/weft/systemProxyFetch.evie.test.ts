import type * as Undici from "undici";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  EMPTY_PROXY_CONFIG,
  createSystemProxyDispatcher,
  isAlwaysBypassHost,
  mergeProxyConfigs,
  normalizeProxyUrl,
  parseMacOsScutilProxyOutput,
  parseWindowsRegProxyOutput,
  readEnvProxyConfig,
  shouldBypassProxy,
} from "./systemProxyFetch.ts";

const REAL_MACOS_CLASH_SCUTIL_OUTPUT = `<dictionary> {
  ExceptionsList : <array> {
    0 : *zhihu.com
    1 : *zhimg.com
    2 : *jd.com
    3 : 100ime-iat-api.xfyun.cn
    4 : *360buyimg.com
    5 : localhost
    6 : *.local
    7 : 127.*
    8 : 10.*
    9 : 172.16.*
    10 : 172.17.*
    11 : 172.18.*
    12 : 172.19.*
    13 : 172.2*
    14 : 172.30.*
    15 : 172.31.*
    16 : 192.168.*
  }
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  ProxyAutoConfigEnable : 0
  SOCKSEnable : 1
  SOCKSPort : 7890
  SOCKSProxy : 127.0.0.1
}`;

describe("systemProxyFetch", () => {
  it("normalizes HTTP, HTTPS, SOCKS5, and socks5h proxy URLs safely", () => {
    expect(normalizeProxyUrl("127.0.0.1:7890")).toBe("http://127.0.0.1:7890/");
    expect(normalizeProxyUrl("http://127.0.0.1:7890")).toBe("http://127.0.0.1:7890/");
    expect(normalizeProxyUrl("https://proxy.corp:8443")).toBe("https://proxy.corp:8443/");
    expect(normalizeProxyUrl("socks5h://127.0.0.1:7891")).toBe("socks5://127.0.0.1:7891");
    expect(normalizeProxyUrl("socks5://127.0.0.1:7891")).toBe("socks5://127.0.0.1:7891");
    expect(normalizeProxyUrl("ftp://127.0.0.1:21")).toBeUndefined();
    expect(normalizeProxyUrl("   ")).toBeUndefined();
  });

  it("parses macOS scutil --proxy output for HTTP/HTTPS and SOCKS-only setups", () => {
    const clash = parseMacOsScutilProxyOutput(REAL_MACOS_CLASH_SCUTIL_OUTPUT);
    expect(clash.httpProxy).toBe("http://127.0.0.1:7890/");
    expect(clash.httpsProxy).toBe("http://127.0.0.1:7890/");
    expect(clash.noProxy).toContain("*zhihu.com");
    expect(clash.noProxy).toContain("192.168.*");
    expect(clash.noProxy).toContain("localhost");

    const socksOnly = parseMacOsScutilProxyOutput(`<dictionary> {
      HTTPEnable : 0
      HTTPProxy : 127.0.0.1
      HTTPPort : 7890
      HTTPSEnable : 0
      SOCKSEnable : 1
      SOCKSProxy : 127.0.0.1
      SOCKSPort : 1080
    }`);
    expect(socksOnly.httpProxy).toBe("socks5://127.0.0.1:1080");
    expect(socksOnly.httpsProxy).toBe("socks5://127.0.0.1:1080");
  });

  it("parses Windows Internet Settings registry proxy output", () => {
    const single = parseWindowsRegProxyOutput(`
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    127.0.0.1:7890
    ProxyOverride    REG_SZ    localhost;127.*;*.local;<local>
`);
    expect(single).toEqual({
      httpProxy: "http://127.0.0.1:7890/",
      httpsProxy: "http://127.0.0.1:7890/",
      noProxy: ["localhost", "127.*", "*.local", "<local>"],
    });

    const perScheme = parseWindowsRegProxyOutput(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080
    ProxyOverride    REG_SZ    10.0.0.0/8
`);
    expect(perScheme).toEqual({
      httpProxy: "http://127.0.0.1:8080/",
      httpsProxy: "http://127.0.0.1:8443/",
      noProxy: ["10.0.0.0/8"],
    });

    const disabled = parseWindowsRegProxyOutput(`
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    127.0.0.1:7890
`);
    expect(disabled).toEqual(EMPTY_PROXY_CONFIG);
  });

  it("always bypasses loopback/local hosts and respects ExceptionsList/NO_PROXY rules", () => {
    expect(isAlwaysBypassHost("127.0.0.1")).toBe(true);
    expect(isAlwaysBypassHost("127.0.0.42")).toBe(true);
    expect(isAlwaysBypassHost("localhost")).toBe(true);
    expect(isAlwaysBypassHost("api.localhost")).toBe(true);
    expect(isAlwaysBypassHost("[::1]")).toBe(true);
    expect(isAlwaysBypassHost("Mac-mini.local")).toBe(true);
    expect(isAlwaysBypassHost("generativelanguage.googleapis.com")).toBe(false);

    const { noProxy } = parseMacOsScutilProxyOutput(REAL_MACOS_CLASH_SCUTIL_OUTPUT);
    expect(
      shouldBypassProxy(
        new URL("https://generativelanguage.googleapis.com/v1beta/openai"),
        noProxy,
      ),
    ).toBe(false);
    expect(shouldBypassProxy(new URL("https://api.openai.com/v1/chat/completions"), noProxy)).toBe(
      false,
    );
    expect(shouldBypassProxy(new URL("http://127.0.0.1:3773/mcp"), [])).toBe(true);
    expect(shouldBypassProxy(new URL("https://www.zhihu.com/question/1"), noProxy)).toBe(true);
    expect(shouldBypassProxy(new URL("http://192.168.1.10:11434/v1/models"), noProxy)).toBe(true);
    expect(shouldBypassProxy(new URL("http://10.2.3.4/internal"), noProxy)).toBe(true);
    expect(shouldBypassProxy(new URL("http://10.2.3.4/internal"), ["10.0.0.0/8"])).toBe(true);
    expect(shouldBypassProxy(new URL("http://intranet/api"), ["<local>"])).toBe(true);
    expect(shouldBypassProxy(new URL("https://corp.test:8443/v1"), ["corp.test:8443"])).toBe(true);
    expect(shouldBypassProxy(new URL("https://corp.test:443/v1"), ["corp.test:8443"])).toBe(false);
  });

  it("prioritizes explicit env proxy over OS proxy while merging bypass lists", () => {
    const envCfg = readEnvProxyConfig({
      HTTPS_PROXY: "http://127.0.0.1:9999",
      NO_PROXY: "internal.corp,169.254.0.0/16",
    });
    const osCfg = parseMacOsScutilProxyOutput(REAL_MACOS_CLASH_SCUTIL_OUTPUT);
    const merged = mergeProxyConfigs(envCfg, osCfg);
    expect(merged.httpsProxy).toBe("http://127.0.0.1:9999/");
    expect(merged.httpProxy).toBe("http://127.0.0.1:7890/");
    expect(merged.noProxy).toContain("internal.corp");
    expect(merged.noProxy).toContain("*zhihu.com");
  });

  it("routes external HTTPS requests through OS proxy, keeps loopback direct, and adapts dynamically on refresh", async () => {
    const directCalls: Array<string> = [];
    const proxyCalls = new Map<string, Array<string>>();
    const closedProxyUris: Array<string> = [];

    const makeFakeAgent = (label: string, onClose?: () => void) =>
      ({
        dispatch: vi.fn((opts: Undici.Dispatcher.DispatchOptions) => {
          const target = `${String(opts.origin)}${opts.path}`;
          if (label === "direct") {
            directCalls.push(target);
          } else {
            const list = proxyCalls.get(label) ?? [];
            list.push(target);
            proxyCalls.set(label, list);
          }
          return true;
        }),
        close: vi.fn(async () => {
          onClose?.();
        }),
        destroy: vi.fn(async () => {}),
      }) as unknown as Undici.Dispatcher;

    let currentOsConfig = parseMacOsScutilProxyOutput(REAL_MACOS_CLASH_SCUTIL_OUTPUT);
    const readOsProxySync = vi.fn(() => currentOsConfig);
    const readOsProxyAsync = vi.fn(async () => currentOsConfig);
    let env: NodeJS.ProcessEnv = {};

    const controller = createSystemProxyDispatcher({
      platform: "darwin",
      getEnv: () => env,
      readOsProxySync,
      readOsProxyAsync,
      createDirectAgent: () => makeFakeAgent("direct"),
      createProxyAgent: (uri) => makeFakeAgent(uri, () => closedProxyUris.push(uri)),
    });

    const noopHandler = {} as Undici.Dispatcher.DispatchHandler;

    // 1. Loopback requests bypass proxy completely without even probing OS proxy.
    controller.dispatcher.dispatch(
      { origin: "http://127.0.0.1:3773", path: "/mcp", method: "POST" },
      noopHandler,
    );
    expect(directCalls).toEqual(["http://127.0.0.1:3773/mcp"]);
    expect(readOsProxySync).not.toHaveBeenCalled();

    // 2. Google AI Studio goes through the macOS system proxy (127.0.0.1:7890).
    controller.dispatcher.dispatch(
      {
        origin: "https://generativelanguage.googleapis.com",
        path: "/v1beta/openai/chat/completions",
        method: "POST",
      },
      noopHandler,
    );
    expect(readOsProxySync).toHaveBeenCalledTimes(1);
    expect(proxyCalls.get("http://127.0.0.1:7890/")).toEqual([
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    ]);

    // 3. Hosts in ExceptionsList go direct.
    controller.dispatcher.dispatch(
      { origin: "https://www.zhihu.com", path: "/", method: "GET" },
      noopHandler,
    );
    expect(directCalls).toContain("https://www.zhihu.com/");

    // 4. Refresh when OS proxy is unchanged reports false and keeps the pooled agent.
    expect(await controller.refreshOsProxy()).toBe(false);
    expect(closedProxyUris).toEqual([]);

    // 5. User turns off the system proxy -> refresh reports true, closes old ProxyAgent, and routes direct.
    currentOsConfig = EMPTY_PROXY_CONFIG;
    expect(await controller.refreshOsProxy()).toBe(true);
    expect(closedProxyUris).toEqual(["http://127.0.0.1:7890/"]);

    controller.dispatcher.dispatch(
      {
        origin: "https://generativelanguage.googleapis.com",
        path: "/v1beta/openai/models",
        method: "GET",
      },
      noopHandler,
    );
    expect(directCalls).toContain("https://generativelanguage.googleapis.com/v1beta/openai/models");

    // 6. Opt-out env disables OS proxy even if enabled again.
    currentOsConfig = parseMacOsScutilProxyOutput(REAL_MACOS_CLASH_SCUTIL_OUTPUT);
    env = { EVIE_DISABLE_SYSTEM_PROXY: "1" };
    expect(await controller.refreshOsProxy()).toBe(false);
    expect(controller.getEffectiveConfig()).toEqual(EMPTY_PROXY_CONFIG);

    await controller.dispatcher.close();
  });
});
