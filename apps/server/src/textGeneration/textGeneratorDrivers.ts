import type { TextGeneratorKind, TextGeneratorModel } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";

import { refreshSystemProxyConfig } from "../weft/systemProxyFetch.ts";

/** Where a text generator is reached, with its key already read from wherever settings keep it. */
export interface TextGeneratorConnection {
  readonly baseUrl: string;
  readonly apiKey: string;
  /** Names the generator in errors, such as its label or host. */
  readonly label: string;
}

/** Why a model API call failed, worded for the person who configured it. */
export class TextGeneratorRequestError extends Schema.TaggedError<TextGeneratorRequestError>()(
  "TextGeneratorRequestError",
  { detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

export interface TextGeneratorImageInput {
  readonly mimeType: string;
  readonly base64: string;
}

export interface TextGeneratorDriver {
  readonly kind: TextGeneratorKind;
  readonly generate: (
    connection: TextGeneratorConnection,
    model: string,
    prompt: string,
    images?: ReadonlyArray<TextGeneratorImageInput> | undefined,
  ) => Effect.Effect<string, TextGeneratorRequestError, HttpClient.HttpClient>;
  readonly listModels: (
    connection: TextGeneratorConnection,
  ) => Effect.Effect<
    ReadonlyArray<TextGeneratorModel>,
    TextGeneratorRequestError,
    HttpClient.HttpClient
  >;
}

const GENERATE_TIMEOUT = "2 minutes";
const LIST_MODELS_TIMEOUT = "25 seconds";
const MAX_MODEL_PAGES = 10;
const MAX_ERROR_DETAIL_LENGTH = 300;

const ApiErrorBody = Schema.Struct({
  error: Schema.Struct({ message: Schema.String }),
});
const decodeApiErrorBody = Schema.decodeUnknownOption(ApiErrorBody);

const describeStatus = (label: string, status: number, message: string | undefined) => {
  const reason =
    status === 401 || status === 403
      ? "rejected the API key"
      : status === 404
        ? "couldn't find that model or endpoint"
        : status === 429
          ? "is rate-limiting requests"
          : `returned HTTP ${status}`;
  const trimmed = message?.trim();
  const end =
    (trimmed?.codePointAt(MAX_ERROR_DETAIL_LENGTH - 1) ?? 0) > 0xffff
      ? MAX_ERROR_DETAIL_LENGTH - 1
      : MAX_ERROR_DETAIL_LENGTH;
  const detail = trimmed?.slice(0, end);
  return `${label} ${reason}${detail ? `: ${detail}` : "."}`;
};

const endpoint = (connection: TextGeneratorConnection, path: string) => {
  const url = new URL(connection.baseUrl);
  // The settings schema accepts a trailing empty "?" or "#"; drop them so the path lands in the pathname.
  url.search = "";
  url.hash = "";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${path}`;
  return url.toString();
};

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);
const RETRYABLE_SOCKET_ERROR_CODES = new Set([
  "ECONNRESET",
  "EPIPE",
  "ECONNABORTED",
  "UND_ERR_SOCKET",
  "UND_ERR_CLOSED",
  "UND_ERR_BODY_TIMEOUT",
]);

function isQuickRetryableTransportError(cause: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = cause;
  while (current && typeof current === "object" && !visited.has(current)) {
    visited.add(current);
    const record = current as {
      readonly code?: unknown;
      readonly name?: unknown;
      readonly cause?: unknown;
    };
    const code = typeof record.code === "string" ? record.code : "";
    const name = typeof record.name === "string" ? record.name : "";
    if (
      code === "UND_ERR_CONNECT_TIMEOUT" ||
      code === "ETIMEDOUT" ||
      name === "ConnectTimeoutError" ||
      name === "AbortError"
    ) {
      return false;
    }
    if (RETRYABLE_SOCKET_ERROR_CODES.has(code)) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

/** Sends a request and decodes a 2xx JSON body; anything else becomes a readable error. */
const sendJson = Effect.fn("TextGenerator.sendJson")(function* <S extends Schema.Top>(
  label: string,
  request: HttpClientRequest.HttpClientRequest,
  schema: S,
) {
  const http = yield* HttpClient.HttpClient;
  const executeOnce = () =>
    http.execute(request).pipe(
      // A redirect could carry the key to another origin.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    );

  let response: HttpClientResponse.HttpClientResponse | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const attemptResult = yield* Effect.result(executeOnce());
    if (attemptResult._tag === "Failure") {
      const cause = attemptResult.failure;
      if (attempt === 0) {
        // Refresh cached OS proxy settings on transport failure so toggling or switching proxies
        // recovers transparently on the same user action without re-waiting on unchanged timeouts.
        const proxyChanged = yield* Effect.promise(() =>
          refreshSystemProxyConfig().catch(() => false),
        );
        if (proxyChanged) {
          continue;
        }
        if (isQuickRetryableTransportError(cause)) {
          yield* Effect.sleep("150 millis");
          continue;
        }
      }
      return yield* new TextGeneratorRequestError({
        detail: `Couldn't reach ${label}. Check the base URL and your connection.`,
        cause,
      });
    }

    const candidate = attemptResult.success;
    if (attempt === 0 && TRANSIENT_HTTP_STATUSES.has(candidate.status)) {
      // Drain body before retrying so the underlying keep-alive socket can be released cleanly.
      yield* candidate.text.pipe(Effect.ignore);
      yield* Effect.sleep("200 millis");
      continue;
    }
    response = candidate;
    break;
  }

  if (response === undefined) {
    return yield* new TextGeneratorRequestError({
      detail: `Couldn't reach ${label}. Check the base URL and your connection.`,
    });
  }
  const body = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
  if (response.status < 200 || response.status >= 300) {
    // Google AI Studio's OpenAI-compatible chat endpoint returns errors wrapped in a 1-element array.
    const errorPayload = Array.isArray(body) ? body[0] : body;
    const message = decodeApiErrorBody(errorPayload).pipe((option) =>
      option._tag === "Some" ? option.value.error.message : undefined,
    );
    return yield* new TextGeneratorRequestError({
      detail: describeStatus(label, response.status, message),
    });
  }
  return yield* Schema.decodeUnknownEffect(schema)(body).pipe(
    Effect.mapError(
      (cause) =>
        new TextGeneratorRequestError({
          detail: `${label} returned a reply T3 Code couldn't read.`,
          cause,
        }),
    ),
  );
});

const withTimeout =
  (label: string, duration: typeof GENERATE_TIMEOUT | typeof LIST_MODELS_TIMEOUT) =>
  <A, R>(effect: Effect.Effect<A, TextGeneratorRequestError, R>) =>
    effect.pipe(
      Effect.timeoutOrElse({
        duration,
        orElse: () =>
          Effect.fail(
            new TextGeneratorRequestError({ detail: `${label} took too long to respond.` }),
          ),
      }),
    );

const sortModels = (models: Iterable<TextGeneratorModel>) =>
  [...models].sort((left, right) => left.id.localeCompare(right.id));

const readModel = (entry: { readonly id: string; readonly name?: string | null | undefined }) => {
  const id = entry.id.trim();
  return id ? { id, name: entry.name?.trim() || id } : undefined;
};

const ChatCompletion = Schema.Struct({
  choices: Schema.Array(
    Schema.Struct({
      finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
      message: Schema.Struct({ content: Schema.optional(Schema.NullOr(Schema.String)) }),
    }),
  ),
});
const OpenAIModelList = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({ id: Schema.String, name: Schema.optional(Schema.NullOr(Schema.String)) }),
  ),
});

function isGoogleFlashTextModel(
  baseUrl: string,
  model: string,
): {
  readonly isGoogleFlash: boolean;
  readonly needsLowReasoning: boolean;
} {
  let hostname = "";
  try {
    hostname = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return { isGoogleFlash: false, needsLowReasoning: false };
  }
  if (hostname !== "generativelanguage.googleapis.com") {
    return { isGoogleFlash: false, needsLowReasoning: false };
  }
  const normalized = model
    .trim()
    .toLowerCase()
    .replace(/^models\//, "");
  if (
    !normalized.startsWith("gemini-") ||
    !normalized.includes("flash") ||
    normalized.includes("tts") ||
    normalized.includes("image") ||
    normalized.includes("live") ||
    normalized.includes("omni")
  ) {
    return { isGoogleFlash: false, needsLowReasoning: false };
  }
  const isLite = normalized.includes("flash-lite") || normalized.includes("flash_lite");
  // Gemini 3.x Flash and gemini-flash-latest default to deep reasoning (3-11s on short tasks);
  // sending reasoning_effort="low" cuts latency 4-7x while keeping high rewrite quality.
  const needsLowReasoning = !isLite && /^gemini-(?:3(?:\.\d+)?-)?flash(?:$|[-_])/.test(normalized);
  return { isGoogleFlash: true, needsLowReasoning };
}

export function buildOpenAICompatibleChatBody(
  connection: Pick<TextGeneratorConnection, "baseUrl">,
  model: string,
  prompt: string,
  images?: ReadonlyArray<TextGeneratorImageInput> | undefined,
): {
  readonly model: string;
  readonly messages: ReadonlyArray<{
    readonly role: "user";
    readonly content:
      | string
      | ReadonlyArray<
          | { readonly type: "text"; readonly text: string }
          | { readonly type: "image_url"; readonly image_url: { readonly url: string } }
        >;
  }>;
  readonly temperature?: number;
  readonly max_tokens?: number;
  readonly reasoning_effort?: "low";
} {
  const content =
    images && images.length > 0
      ? [
          { type: "text" as const, text: prompt },
          ...images.map((image) => ({
            type: "image_url" as const,
            image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
          })),
        ]
      : prompt;
  const body = { model, messages: [{ role: "user" as const, content }] };
  const google = isGoogleFlashTextModel(connection.baseUrl, model);
  if (!google.isGoogleFlash) {
    return body;
  }
  return {
    ...body,
    temperature: 0.25,
    max_tokens: 2048,
    ...(google.needsLowReasoning ? { reasoning_effort: "low" as const } : {}),
  };
}

const openAICompatible: TextGeneratorDriver = {
  kind: "openaiCompatible",
  generate: (connection, model, prompt, images) => {
    const { label } = connection;
    let request = HttpClientRequest.post(endpoint(connection, "/chat/completions")).pipe(
      HttpClientRequest.bodyJsonUnsafe(
        buildOpenAICompatibleChatBody(connection, model, prompt, images),
      ),
    );
    if (connection.apiKey) request = HttpClientRequest.bearerToken(request, connection.apiKey);
    return sendJson(label, request, ChatCompletion).pipe(
      Effect.flatMap((completion) => {
        const choice = completion.choices[0];
        const text = choice?.message.content?.trim();
        if (choice?.finish_reason === "length") {
          return Effect.fail(
            new TextGeneratorRequestError({ detail: `${label} reached its output limit.` }),
          );
        }
        return text
          ? Effect.succeed(text)
          : Effect.fail(new TextGeneratorRequestError({ detail: `${label} returned no text.` }));
      }),
      withTimeout(label, GENERATE_TIMEOUT),
    );
  },
  listModels: (connection) => {
    const { label } = connection;
    let request = HttpClientRequest.get(endpoint(connection, "/models"));
    if (connection.apiKey) request = HttpClientRequest.bearerToken(request, connection.apiKey);
    return sendJson(label, request, OpenAIModelList).pipe(
      Effect.map((list) => sortModels(list.data.flatMap((entry) => readModel(entry) ?? []))),
      withTimeout(label, LIST_MODELS_TIMEOUT),
    );
  },
};

const ANTHROPIC_VERSION = "2023-06-01";
const AnthropicMessage = Schema.Struct({
  stop_reason: Schema.optional(Schema.NullOr(Schema.String)),
  content: Schema.Array(
    Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.NullOr(Schema.String)) }),
  ),
});
const AnthropicModelPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      display_name: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
  has_more: Schema.optional(Schema.Boolean),
  last_id: Schema.optional(Schema.NullOr(Schema.String)),
});

const anthropicRequest = (request: HttpClientRequest.HttpClientRequest, apiKey: string) =>
  request.pipe(
    HttpClientRequest.setHeader("x-api-key", apiKey),
    HttpClientRequest.setHeader("anthropic-version", ANTHROPIC_VERSION),
  );

const anthropic: TextGeneratorDriver = {
  kind: "anthropic",
  generate: (connection, model, prompt, images) => {
    const { label } = connection;
    const content =
      images && images.length > 0
        ? [
            { type: "text" as const, text: prompt },
            ...images.map((image) => ({
              type: "image" as const,
              source: {
                type: "base64" as const,
                media_type: image.mimeType,
                data: image.base64,
              },
            })),
          ]
        : prompt;
    const request = anthropicRequest(
      HttpClientRequest.post(endpoint(connection, "/messages")).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          model,
          max_tokens: 8192,
          messages: [{ role: "user", content }],
        }),
      ),
      connection.apiKey,
    );
    return sendJson(label, request, AnthropicMessage).pipe(
      Effect.flatMap((message) => {
        if (message.stop_reason === "max_tokens") {
          return Effect.fail(
            new TextGeneratorRequestError({ detail: `${label} reached its output limit.` }),
          );
        }
        const text = message.content
          .flatMap((block) => (block.type === "text" && block.text ? [block.text] : []))
          .join("")
          .trim();
        return text
          ? Effect.succeed(text)
          : Effect.fail(new TextGeneratorRequestError({ detail: `${label} returned no text.` }));
      }),
      withTimeout(label, GENERATE_TIMEOUT),
    );
  },
  listModels: Effect.fn("TextGenerator.anthropic.listModels")(
    function* (connection) {
      const { label } = connection;
      const models = new Map<string, TextGeneratorModel>();
      let after: string | undefined;
      for (let page = 0; page < MAX_MODEL_PAGES; page++) {
        let request = HttpClientRequest.get(endpoint(connection, "/models")).pipe(
          HttpClientRequest.setUrlParam("limit", "1000"),
        );
        if (after) request = HttpClientRequest.setUrlParam(request, "after_id", after);
        const result = yield* sendJson(
          label,
          anthropicRequest(request, connection.apiKey),
          AnthropicModelPage,
        );
        for (const entry of result.data) {
          const model = readModel({ id: entry.id, name: entry.display_name });
          if (model) models.set(model.id, model);
        }
        if (!result.has_more || !result.last_id || result.last_id === after) break;
        after = result.last_id;
      }
      return sortModels(models.values());
    },
    (effect, connection) => effect.pipe(withTimeout(connection.label, LIST_MODELS_TIMEOUT)),
  ),
};

export const TEXT_GENERATOR_DRIVERS: Readonly<Record<TextGeneratorKind, TextGeneratorDriver>> = {
  openaiCompatible: openAICompatible,
  anthropic,
};
