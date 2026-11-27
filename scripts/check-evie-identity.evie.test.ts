// @effect-diagnostics nodeBuiltinImport:off - The guard's own test builds fixture repositories on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, describe, it } from "@effect/vitest";

import {
  findEvieIdentityProblems,
  formatEvieIdentityProblem,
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

  it("已知缺口只汇报、不算失败，且每条都写了位置、原因、改法", () => {
    const report = findEvieIdentityProblems(repoRoot);
    assert.isAbove(report.gaps.length, 0, "known gaps 应当记录 T1 没覆盖的身份点");
    for (const gap of report.gaps) {
      assert.match(formatEvieIdentityProblem(gap), /^[^:]+(:\d+)?: .+。.+。$/);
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

  it("负例｜httpCors 的渲染进程 origin 改回 t3code://app", () => {
    const report = fixtureRepo({
      "apps/server/src/httpCors.ts": `export const DESKTOP_RENDERER_ORIGINS = ["t3code://app", "t3code-dev://app"];
`,
    });
    assertMentions(
      problemsIn(report, "apps/server/src/httpCors.ts"),
      '仍有官方值 "t3code://app"',
      "缺少 EVIE_PROTOCOL_SCHEME",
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
