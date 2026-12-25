import {
  CLIENT_CAPABILITIES_QUERY_PARAM,
  HTTP_USAGE_LIMIT_SOURCES_CAPABILITY,
  LIVE_RESPONSE_STREAMING_CAPABILITY,
  SETTINGS_SECRET_REFERENCES_CAPABILITY,
} from "@t3tools/contracts/environment";
import { describe, expect, it } from "vite-plus/test";

import { appendOrchestrationProtocol } from "./compatibility.ts";

describe("Evie liveResponseStreaming client capability", () => {
  it("advertises liveResponseStreaming alongside upstream capabilities", () => {
    const socketUrl = new URL(
      appendOrchestrationProtocol("wss://host.test/ws?wsTicket=ticket-1&clientSurface=web"),
    );
    const capabilities =
      socketUrl.searchParams.get(CLIENT_CAPABILITIES_QUERY_PARAM)?.split(",") ?? [];

    expect(capabilities).toEqual([
      SETTINGS_SECRET_REFERENCES_CAPABILITY,
      HTTP_USAGE_LIMIT_SOURCES_CAPABILITY,
      LIVE_RESPONSE_STREAMING_CAPABILITY,
    ]);
    expect(socketUrl.searchParams.get("wsTicket")).toBe("ticket-1");
    expect(socketUrl.searchParams.get("clientSurface")).toBe("web");
  });
});
