import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { ChatAttachmentId, type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGenerators from "../textGeneration/TextGenerators.ts";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64");

it.effect.each([
  {
    kind: "openaiCompatible" as const,
    reply: { choices: [{ message: { content: '{"transcription":"看到截图了"}' } }] },
    assertImageBlock: (content: unknown) => {
      expect(Array.isArray(content)).toBe(true);
      const parts = content as ReadonlyArray<Record<string, unknown>>;
      expect(parts).toHaveLength(2);
      expect(parts[0]).toEqual({ type: "text", text: "Describe the screenshot." });
      expect(parts[1]).toEqual({
        type: "image_url",
        image_url: { url: `data:image/png;base64,${PNG_BASE64}` },
      });
    },
  },
  {
    kind: "anthropic" as const,
    reply: { content: [{ type: "text", text: '{"transcription":"看到截图了"}' }] },
    assertImageBlock: (content: unknown) => {
      expect(Array.isArray(content)).toBe(true);
      const parts = content as ReadonlyArray<Record<string, unknown>>;
      expect(parts).toHaveLength(2);
      expect(parts[0]).toEqual({ type: "text", text: "Describe the screenshot." });
      expect(parts[1]).toEqual({
        type: "image",
        source: { type: "base64", media_type: "image/png", data: PNG_BASE64 },
      });
    },
  },
])(
  "TextGenerators ($kind) forwards image attachments as multimodal content blocks for Bot Rooms",
  ({ kind, reply, assertImageBlock }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const attachmentsDir = yield* fs.makeTempDirectoryScoped({
          prefix: "evie-textgen-img-test-",
        });
        const id = ProviderInstanceId.make("vision-router");
        const attachmentId = ChatAttachmentId.make("room-1-00000000-0000-4000-8000-000000000099");
        yield* fs.writeFile(path.join(attachmentsDir, `${attachmentId}.png`), PNG_BYTES);

        const attachment: ChatAttachment = {
          type: "image",
          id: attachmentId,
          name: "shot.png",
          mimeType: "image/png",
          sizeBytes: PNG_BYTES.byteLength,
        };

        let capturedContent: unknown = null;
        const upstream = vi.fn<typeof fetch>(async (_url, init) => {
          const body = JSON.parse(String(init?.body)) as {
            messages: Array<{ content: unknown }>;
          };
          capturedContent = body.messages[0]?.content;
          return Response.json(reply);
        });

        const layer = TextGenerators.layer.pipe(
          Layer.provideMerge(
            ServerSettings.layerTest({
              textGenerators: {
                [id]: { kind, baseUrl: "https://api.test/v1", apiKey: "secret" },
              },
            }),
          ),
          Layer.provideMerge(Layer.succeed(ServerConfig.ServerConfig, { attachmentsDir } as never)),
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(NodeServices.layer),
          Layer.provide(NodeCrypto.layer),
        );

        const generators = yield* TextGenerators.TextGenerators.pipe(Effect.provide(layer));
        const run = yield* generators.runner(id);
        expect(run).toBeDefined();

        const res = yield* run!({
          operation: "generateTranscriptionPostProcessing",
          cwd: ".",
          prompt: "Describe the screenshot.",
          outputSchema: Schema.Struct({ transcription: Schema.String }),
          modelSelection: { instanceId: id, model: "vision-model" },
          attachments: [attachment],
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));

        expect(res).toEqual({ transcription: "看到截图了" });
        assertImageBlock(capturedContent);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
);
