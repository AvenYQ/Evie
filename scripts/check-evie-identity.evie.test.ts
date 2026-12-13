// oxlint-disable effecttsgo/node-builtin-import -- The guard's own test builds fixture repositories on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, describe, it } from "@effect/vitest";

import {
  findEvieIdentityProblems,
  formatEvieIdentityProblem,
  KNOWN_IDENTITY_GAPS,
  type EvieIdentityReport,
} from "./lib/evie-branding.ts";

const repoRoot = NodePath.dirname(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)));

const fixtures: string[] = [];

const fixtureRepo = (files: Readonly<Record<string, string>>): EvieIdentityReport => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "evie-identity-check-"));
  fixtures.push(root);
  for (const [path, text] of Object.entries(files)) {
    const absolute = NodePath.join(root, path);
    NodeFS.mkdirSync(NodePath.dirname(absolute), { recursive: true });
    NodeFS.writeFileSync(absolute, text);
  }
  return findEvieIdentityProblems(root);
};

/** 只取指定文件的问题，每条都格式化成 CI 日志里的样子。 */
const problemsIn = (report: EvieIdentityReport, path: string): ReadonlyArray<string> =>
  report.problems.filter((problem) => problem.path === path).map(formatEvieIdentityProblem);

const rulesIn = (report: EvieIdentityReport, rule: string): ReadonlyArray<string> =>
  report.problems.filter((problem) => problem.rule === rule).map(formatEvieIdentityProblem);

const assertMentions = (lines: ReadonlyArray<string>, ...needles: ReadonlyArray<string>): void => {
  for (const needle of needles) {
    assert.isTrue(
      lines.some((line) => line.includes(needle)),
      `没有一条报错提到 ${needle}：\n${lines.join("\n")}`,
    );
  }
};

describe("check-evie-identity", () => {
  it("当前仓库全绿：身份没有退回官方", () => {
    const report = findEvieIdentityProblems(repoRoot);
    assert.deepStrictEqual(
      report.problems.map(formatEvieIdentityProblem),
      [],
      "身份守卫在当前仓库报了问题，先按提示改回 evieIdentity 的常量",
    );
  });

  it("已知缺口列表与登记表一致：修好一条就删一条，新登一条才有一处", () => {
    const report = findEvieIdentityProblems(repoRoot);
    const surfaced = new Set(report.gaps.map((gap) => gap.why));
    assert.deepStrictEqual(
      KNOWN_IDENTITY_GAPS.filter((gap) => !surfaced.has(gap.why)).map((gap) => gap.path.source),
      [],
      "这些登记的已知缺口已经扫不到了（多半是修好了）：删掉 KNOWN_IDENTITY_GAPS 里对应条目，再补一条断言",
    );
    const registered = new Set(KNOWN_IDENTITY_GAPS.map((gap) => gap.why));
    for (const gap of report.gaps) {
      assert.isTrue(registered.has(gap.why), `未登记的缺口被当成已知缺口放过了：${gap.path}`);
      assert.match(
        formatEvieIdentityProblem(gap),
        /^[^:]+(:\d+)?: .+。.+。$/,
        "已知缺口也要写清位置、原因、改法",
      );
    }
  });

  it("负例｜新代码把本地 home 写死成 ~/.t3", () => {
    const report = fixtureRepo({
      "apps/server/src/identity.ts": `import * as path from "node:path";
export const home = path.join(homedir, ".t3");
`,
    });
    assert.deepStrictEqual(problemsIn(report, "apps/server/src/identity.ts"), [
      'apps/server/src/identity.ts:2: 本地 home 目录写死成官方的 ".t3"，与官方 T3 Code 共用一个库（双开会互相踢、续跑、覆盖）。改用 EVIE_HOME_DIRECTORY_NAME。',
    ]);
  });

  it("负例｜嵌在路径里的 .t3 也要抓到", () => {
    const report = fixtureRepo({
      "apps/server/src/paths.ts": `export const a = "~/.t3";
export const b = "/.t3/userdata";
export const c = "../.t3/scenarios";
export const d = \`\${home}/.t3/userdata\`;
`,
    });
    assert.deepStrictEqual(
      rulesIn(report, "official-home").map((line) => line.split(":")[1]),
      ["1", "2", "3", "4"],
    );
  });

  it("不误报｜属性访问、扩展名、带后缀的名字都不是 home 目录", () => {
    const report = fixtureRepo({
      "apps/server/src/protocol.ts": `const message = event.data?.t3;
export const file = ".t3.json";
export const scheme = "t3code-dev";
export const klass = ".t3-ghostty-input";
`,
    });
    assert.deepStrictEqual(rulesIn(report, "official-home"), []);
  });

  it("不要漏｜shell 的 # 注释不算回退，非注释行照样报", () => {
    const report = fixtureRepo({
      "weft/sync.sh": `#!/usr/bin/env bash
# 官方 home 是 ~/.t3，这里是注释
TAG="$HOME/.t3"
`,
    });
    const lines = rulesIn(report, "official-home");
    assert.deepStrictEqual(lines.length, 1, lines.join("\n"));
    assert.match(lines[0] ?? "", /^weft\/sync\.sh:3:/);
  });

  it("负例｜DesktopStatePaths 整份取回上游，home 变回 .t3", () => {
    const report = fixtureRepo({
      "apps/desktop/src/app/DesktopStatePaths.ts": `export const resolveStatePaths = (input: { homeDirectory: string }) =>
  input.joinPath(input.homeDirectory, ".t3");
`,
    });
    const lines = problemsIn(report, "apps/desktop/src/app/DesktopStatePaths.ts");
    assertMentions(lines, "缺少 EVIE_HOME_DIRECTORY_NAME", '仍有官方值 ".t3"');
    assertMentions(lines, "apps/desktop/src/app/DesktopStatePaths.ts:2:");
  });

  it("负例｜ElectronProtocol 的 URL scheme 改回 t3code", () => {
    const report = fixtureRepo({
      "apps/desktop/src/electron/ElectronProtocol.ts": `export const DESKTOP_PRODUCTION_SCHEME = "t3code";
export const DESKTOP_DEVELOPMENT_SCHEME = "t3code-dev";
`,
    });
    assertMentions(
      problemsIn(report, "apps/desktop/src/electron/ElectronProtocol.ts"),
      '仍有官方值 "t3code"',
      '仍有官方值 "t3code-dev"',
      "缺少 EVIE_PROTOCOL_SCHEME",
    );
  });

  it("负例｜httpCors 的窗口 origin 写死字面量，不走 evieIdentity 常量", () => {
    const report = fixtureRepo({
      "apps/server/src/httpCors.ts": `export const DESKTOP_RENDERER_ORIGINS = ["t3code://app", "t3code-dev://app"];
`,
    });
    assertMentions(
      problemsIn(report, "apps/server/src/httpCors.ts"),
      '仍有官方值 "t3code://app"',
      "缺少 EVIE_WINDOW_ORIGIN_SCHEME",
      "窗口请求本地后端被 CORS 拒",
    );
    // 同一条还会被通用扫描抓到，规则不是只靠登记表。
    assertMentions(rulesIn(report, "official-scheme"), "apps/server/src/httpCors.ts:1:");
  });

  it("负例｜build-desktop-artifact 的 appId 改回 com.t3tools.t3code", () => {
    const report = fixtureRepo({
      "scripts/build-desktop-artifact.ts": `const DESKTOP_APP_ID = "com.t3tools.t3code";
const protocols = { schemes: ["t3code", "t3code-dev"] };
`,
    });
    const lines = problemsIn(report, "scripts/build-desktop-artifact.ts");
    assertMentions(
      lines,
      '仍有官方值 DESKTOP_APP_ID = "com.t3tools.t3code"',
      '仍有官方值 schemes: ["t3code"',
      "缺少 DESKTOP_APP_ID = EVIE_APP_ID",
    );
    assertMentions(rulesIn(report, "official-bundle-id"), "scripts/build-desktop-artifact.ts:1:");
  });

  it("负例｜DesktopUserData 的 userData 目录名改回 t3code-v2", () => {
    const report = fixtureRepo({
      "apps/desktop/src/app/DesktopUserData.ts": `export const PRODUCTION = "t3code-v2";
export const DEVELOPMENT = "t3code-dev";
`,
    });
    const lines = problemsIn(report, "apps/desktop/src/app/DesktopUserData.ts");
    assertMentions(
      lines,
      '仍有官方值 "t3code-v2"',
      '仍有官方值 "t3code-dev"',
      "缺少 EVIE_USER_DATA_DIR_NAME",
    );
    assertMentions(
      rulesIn(report, "official-user-data"),
      "apps/desktop/src/app/DesktopUserData.ts:1:",
    );
  });

  it("负例｜evieIdentity 自己的值被改回官方", () => {
    const report = fixtureRepo({
      "packages/shared/src/evieIdentity.ts": `export const EVIE_HOME_DIRECTORY_NAME = ".t3";
export const EVIE_PROTOCOL_SCHEME = "t3code";
export const EVIE_APP_ID = "com.t3tools.t3code";
`,
    });
    assertMentions(
      problemsIn(report, "packages/shared/src/evieIdentity.ts"),
      '仍有官方值 EVIE_HOME_DIRECTORY_NAME = ".t3"',
      '仍有官方值 EVIE_PROTOCOL_SCHEME = "t3code"',
      '仍有官方值 EVIE_APP_ID = "com.t3tools.t3code"',
      "恢复 Evie 的身份值（appId、userData、scheme、home、CLI 名、更新源）",
    );
  });

  it("允许名单｜远端 SSH 脚本里的 ~/.t3 不算回退", () => {
    const report = fixtureRepo({
      "apps/server/src/device/sshDeviceScript.ts": `const root = path.join(homedir, '.t3', 'device');
`,
    });
    assert.deepStrictEqual(rulesIn(report, "official-home"), []);
  });

  it("允许名单｜WSL/SSH 远端保留 ~/.t3 不算回退", () => {
    const report = fixtureRepo({
      "apps/desktop/src/backend/DesktopBackendConfiguration.ts": `const bootstrap = { t3Home: "~/.t3" };
`,
      "apps/desktop/src/wsl/DesktopWslEnvironment.ts": `const parent = 'runtime_parent="$HOME/.t3/wsl-runtime"';
`,
      "packages/ssh/src/tunnel.ts": `T3_RUNTIME_DIR="$HOME/.t3/runtime/versions/$V"
`,
    });
    assert.deepStrictEqual(rulesIn(report, "official-home"), []);
  });

  it("允许名单｜mobile dev client 的包名与 scheme 豁免，但同一行其它规则照查", () => {
    const report = fixtureRepo({
      "scripts/e2e.config.ts": `export const dev = { bundleId: "com.t3tools.t3code.dev", userData: "t3code-v2" };
`,
    });
    assert.deepStrictEqual(rulesIn(report, "official-bundle-id"), []);
    assertMentions(rulesIn(report, "official-user-data"), "scripts/e2e.config.ts:1:");
  });

  it("收窄后｜mobile 场景里的 t3code://（非 dev）仍按官方 scheme 报", () => {
    const report = fixtureRepo({
      "scripts/scenarios/app.ts": `await device.openLink("t3code://threads/1");
`,
    });
    assertMentions(rulesIn(report, "official-scheme"), "scripts/scenarios/app.ts:1:");
  });

  it("定点守卫｜apps/desktop/src/main.ts 丢了 Evie 启动环境别名入口", () => {
    const report = fixtureRepo({
      "apps/desktop/src/main.ts": `import * as MacPermissions from "./permissions/MacPermissions.ts";
`,
    });
    assertMentions(
      problemsIn(report, "apps/desktop/src/main.ts"),
      "缺少 ./weft/evieStartupEnvEffect.ts",
    );
  });

  it("定点守卫｜apps/server/src/bin.ts 丢了 applyEvieEnvAliases", () => {
    const report = fixtureRepo({
      "apps/server/src/bin.ts": `import { isEntrypoint } from "./entrypoint.ts";
`,
    });
    assertMentions(problemsIn(report, "apps/server/src/bin.ts"), "缺少 applyEvieEnvAliases");
  });

  it("定点守卫｜scripts/dev-runner.ts 把 dev home 写死回 .t3", () => {
    const report = fixtureRepo({
      "scripts/dev-runner.ts": `const base = path.join(homedir, ".t3");
`,
    });
    assertMentions(
      problemsIn(report, "scripts/dev-runner.ts"),
      "缺少 EVIE_HOME_DIRECTORY_NAME",
      '仍有官方值 ".t3"',
      "缺少 EVIE_LEGACY_T3_HOME_DIRECTORY_NAME",
    );
  });

  it("定点守卫｜DesktopLegacyLocalStorage 又开始导入官方 V1 profile", () => {
    const report = fixtureRepo({
      "apps/desktop/src/app/DesktopLegacyLocalStorage.ts": `const V1_PROFILE_NAMES: readonly string[] = ["t3code-v2"];
`,
    });
    assertMentions(
      problemsIn(report, "apps/desktop/src/app/DesktopLegacyLocalStorage.ts"),
      "缺少 const V1_PROFILE_NAMES: readonly string[] = [];",
      '仍有官方值 "t3code-v2"',
    );
  });

  it("定点守卫｜weft/build.sh 丢了 CFBundleURLTypes 的 evie scheme 校验", () => {
    const report = fixtureRepo({
      "weft/build.sh": `#!/usr/bin/env bash
[[ "$BUNDLE_ID" == "app.evie.desktop" ]]
`,
    });
    assertMentions(
      problemsIn(report, "weft/build.sh"),
      "缺少 CFBundleURLTypes",
      '缺少 grep -Fq "evie"',
    );
  });

  it("允许名单｜t3code://pair 配对链接不算回退", () => {
    const report = fixtureRepo({
      "packages/shared/src/remote.ts": `export const link = (url: string) => \`t3code://pair?\${url}\`;
`,
    });
    assert.deepStrictEqual(rulesIn(report, "official-scheme"), []);
  });

  it("注释里提到 .t3 不算回退", () => {
    const report = fixtureRepo({
      "apps/server/src/notes.ts": `/** 老 home 是 ".t3"，迁移见 docs/evie。 */
export const x = 1;
`,
    });
    assert.deepStrictEqual(
      report.problems.filter((problem) => problem.rule !== "identity-file"),
      [],
    );
  });
});

// 临时仓库在用例结束时删掉，不留在 /tmp 里。
process.on("exit", () => {
  for (const root of fixtures) NodeFS.rmSync(root, { recursive: true, force: true });
});
