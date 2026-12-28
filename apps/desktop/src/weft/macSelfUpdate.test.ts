import { describe, expect, it } from "vite-plus/test";

import { EVIE_LOCAL_SIGNING_IDENTITY, bundleOf, pickMacZip, swapScript } from "./macSelfUpdate.ts";

const file = (name: string) => ({
  url: new URL(`https://example.test/v1/${name}`),
  info: { url: name },
});

describe("macSelfUpdate", () => {
  it("finds the app bundle the process runs from", () => {
    expect(bundleOf("/Applications/Evie.app/Contents/MacOS/Evie")).toBe("/Applications/Evie.app");
    expect(bundleOf("/usr/local/bin/node")).toBeUndefined();
  });

  it("prefers the zip built for this architecture", () => {
    const files = [file("Evie-1-x64-mac.zip"), file("Evie-1-arm64-mac.zip"), file("Evie-1.dmg")];
    expect(pickMacZip(files, "arm64")?.info.url).toBe("Evie-1-arm64-mac.zip");
    expect(pickMacZip([file("Evie-1-mac.zip")], "arm64")?.info.url).toBe("Evie-1-mac.zip");
    expect(pickMacZip([file("Evie-1.dmg")], "arm64")).toBeUndefined();
  });

  it("keeps the old bundle until the new one is in place, and reopens only when asked", () => {
    const script = swapScript({
      pid: 42,
      from: "/tmp/new/Evie.app",
      to: "/Applications/Evie's.app",
      log: "/tmp/swap.log",
      reopen: true,
    });
    expect(script).toContain("while kill -0 42");
    expect(script).toContain(`mv '/Applications/Evie'\\''s.app' "$old"`);
    expect(script.indexOf('rm -rf "$old"')).toBeGreaterThan(
      script.indexOf("mv '/tmp/new/Evie.app'"),
    );
    expect(script).toContain("/usr/bin/open");
    expect(script).toContain("lsregister -f");
    expect(script).toContain("Assets.car");
    expect(script).toContain('if [ "$icon_changed" = "1" ]');
    expect(script.indexOf("icon_changed=1")).toBeLessThan(script.indexOf('rm -rf "$old"'));
    expect(swapScript({ pid: 1, from: "/a", to: "/b", log: "/c", reopen: false })).not.toContain(
      "/usr/bin/open",
    );
    const renamed = swapScript({
      pid: 7,
      from: "/tmp/new/Evie.app",
      to: "/Applications/Evie.app",
      target: "/Applications/Evie.app",
      log: "/tmp/swap.log",
      reopen: true,
    });
    expect(renamed).toContain(`mv '/tmp/new/Evie.app' '/Applications/Evie.app'`);
    expect(renamed).toContain(`/usr/bin/open '/Applications/Evie.app'`);
  });

  it("re-signs the unpacked bundle with the local certificate before swapping into place", () => {
    const script = swapScript({
      pid: 99,
      from: "/tmp/new/Evie.app",
      to: "/Applications/Evie.app",
      log: "/tmp/swap.log",
      reopen: true,
      signingDir: "/Users/alice's/.evie/signing",
    });
    expect(script).toContain(`sign_dir='/Users/alice'\\''s/.evie/signing'`);
    expect(script).toContain(`sign_name='${EVIE_LOCAL_SIGNING_IDENTITY}'`);
    expect(script).toContain(`sign_id_file="$sign_dir/identity"`);
    expect(script).toContain(`sign_pick "Developer ID Application:" prefix`);
    expect(script).toContain(`sign_pick "Apple Development:" prefix`);
    expect(script).toContain(
      `/usr/bin/security unlock-keychain -p "$(cat "$sign_pass")" "$sign_kc"`,
    );
    expect(script).toContain(
      `/usr/bin/codesign --force --deep --sign "$sign_hash" --keychain "$sign_kc_arg" '/tmp/new/Evie.app'`,
    );
    expect(script).toContain(`/usr/bin/codesign --force --deep --sign - '/tmp/new/Evie.app'`);
    expect(script.indexOf(`sign_pick "Apple Development:" prefix`)).toBeLessThan(
      script.indexOf(`sign_pick "$sign_name" exact`),
    );
    expect(script.indexOf(`/usr/bin/codesign --force --deep --sign "$sign_hash"`)).toBeGreaterThan(
      script.indexOf("while kill -0 99"),
    );
    expect(script.indexOf(`/usr/bin/codesign --force --deep --sign "$sign_hash"`)).toBeLessThan(
      script.indexOf(`mv '/Applications/Evie.app' "$old"`),
    );
    const pinnedScript = swapScript({
      pid: 99,
      from: "/tmp/new/Evie.app",
      to: "/Applications/Evie.app",
      log: "/tmp/swap.log",
      reopen: false,
      signingIdentity: "Apple Development: dev@example.com (TEAM123456)",
    });
    expect(pinnedScript).toContain(`sign_name='Apple Development: dev@example.com (TEAM123456)'`);
    expect(pinnedScript).not.toContain(`sign_pick "Apple Development:" prefix`);
    const defaultScript = swapScript({
      pid: 99,
      from: "/tmp/new/Evie.app",
      to: "/Applications/Evie.app",
      log: "/tmp/swap.log",
      reopen: false,
    });
    expect(defaultScript).toContain('sign_dir="${HOME}/.evie/signing"');
  });
});
