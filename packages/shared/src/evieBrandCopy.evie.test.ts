import { describe, expect, it } from "vite-plus/test";

import { brandEvieTranslationCatalog, brandEvieUiText } from "./evieBrandCopy.ts";

describe("evieBrandCopy", () => {
  it("rewrites T3 Code and standalone T3 app references to Evie while fixing English articles", () => {
    expect(brandEvieUiText("Welcome to T3 Code")).toBe("Welcome to Evie");
    expect(brandEvieUiText("Update T3 Code on Mac mini.")).toBe("Update Evie on Mac mini.");
    expect(brandEvieUiText("Started a T3 thread")).toBe("Started an Evie thread");
    expect(brandEvieUiText("A T3 server is running")).toBe("An Evie server is running");
    expect(brandEvieUiText("已列出 T3 会话")).toBe("已列出 Evie 会话");
    expect(brandEvieUiText("已搜索 T3 工具 2 次")).toBe("已搜索 Evie 工具 2 次");
    expect(brandEvieUiText("此环境的 T3 服务器")).toBe("此环境的 Evie 服务器");
    expect(brandEvieUiText("请设置单独的 T3CODE_HOME")).toBe("请设置单独的 EVIE_HOME");
    expect(brandEvieUiText("T3-Server neu starten")).toBe("Evie-Server neu starten");
  });

  it("preserves external service names, URLs, and technical package/CLI tokens", () => {
    expect(brandEvieUiText("Sign in to T3 Connect before linking T3 Chat.")).toBe(
      "Sign in to T3 Connect before linking T3 Chat.",
    );
    expect(brandEvieUiText("Open https://app.t3.codes or run `t3 serve`.")).toBe(
      "Open https://app.t3.codes or run `t3 serve`.",
    );
    expect(brandEvieUiText("T3 Code uses T3 Connect tunnels.")).toBe(
      "Evie uses T3 Connect tunnels.",
    );
  });

  it("brands nested GT catalogs without altering variable names or ICU branch keys", () => {
    const raw = {
      a: "T3 Code could not start",
      b: ["Update T3 Code on ", ["host"], "."],
      c: [
        [
          "count",
          "plural",
          {
            one: ["Wrote ", ["count"], " T3 feedback report"],
            other: ["Wrote ", ["count"], " T3 feedback reports"],
          },
        ],
      ],
      d: [
        [
          "status",
          "select",
          {
            completed: "Started a T3 thread",
            inProgress: "Starting a T3 thread",
          },
        ],
      ],
    };

    expect(brandEvieTranslationCatalog(raw)).toEqual({
      a: "Evie could not start",
      b: ["Update Evie on ", ["host"], "."],
      c: [
        [
          "count",
          "plural",
          {
            one: ["Wrote ", ["count"], " Evie feedback report"],
            other: ["Wrote ", ["count"], " Evie feedback reports"],
          },
        ],
      ],
      d: [
        [
          "status",
          "select",
          {
            completed: "Started an Evie thread",
            inProgress: "Starting an Evie thread",
          },
        ],
      ],
    });
  });
});
