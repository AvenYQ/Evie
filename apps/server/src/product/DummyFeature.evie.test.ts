import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  type RpcScopeAuthorization,
} from "@t3tools/contracts";
import * as SQLite from "@t3tools/shared/nodeSqliteClient";
import { EVIE_PRODUCT_FLAGS } from "@t3tools/shared/productFlags";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { Rpc, RpcGroup, RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import {
  defineHttpRouteContribution,
  defineNamespacedRpcContribution,
  composeExperimentalServerFeatures,
  isProductFeatureShown,
  mergeRpcContributionGroups,
  productFeatureLayer,
  productHttpRoutesLayer,
  rpcContributionHandlersLayer,
  rpcContributionScopes,
  ServerProduct,
} from "../extensionApi.ts";

const ping = Rpc.make("dummy.ping", { success: Schema.String });
const group = RpcGroup.make(ping);
const path = "/api/extensions/dummy/ping";

it.effect("boots the dummy product twice, calls its authorized RPC and gates its HTTP route", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY)`;
    const feature = {
      id: "dummy",
      version: 1,
      migrations: [
        {
          ownerId: "dummy",
          namespace: "dummy",
          migrations: [
            {
              version: 1,
              name: "CreateDummy",
              run: sql`CREATE TABLE dummy (id INTEGER PRIMARY KEY)`,
            },
          ],
        },
      ],
      rpc: [
        defineNamespacedRpcContribution({
          id: "ping",
          ownerId: "dummy",
          version: 1,
          namespace: "dummy",
          group,
          requiredScopes: { "dummy.ping": AuthOrchestrationReadScope },
          handlers: () => group.toLayerHandler("dummy.ping", () => Effect.succeed("pong")),
        }),
      ],
      httpRoutes: [
        defineHttpRouteContribution({
          id: "ping",
          ownerId: "dummy",
          version: 1,
          method: "GET",
          path,
          handler: Effect.map(isProductFeatureShown("triage"), (shown) =>
            shown ? HttpServerResponse.text("pong") : HttpServerResponse.empty({ status: 404 }),
          ),
        }),
      ],
    };
    for (const triage of [true, false]) {
      const product = composeExperimentalServerFeatures([feature], {
        flags: { ...EVIE_PRODUCT_FLAGS, triage },
      });
      const runtime = Layer.succeed(ServerProduct, product);
      yield* Layer.build(productFeatureLayer.pipe(Layer.provide(runtime))).pipe(Effect.scoped);
      const web = HttpRouter.toWebHandler(
        productHttpRoutesLayer.pipe(Layer.provideMerge(runtime)),
        { disableLogger: true },
      );
      const response = yield* Effect.promise(() =>
        web.handler(new Request("http://localhost" + path)),
      ).pipe(Effect.ensuring(Effect.promise(web.dispose)));
      expect(response.status).toBe(triage ? 200 : 404);
      if (triage) expect(yield* Effect.promise(() => response.text())).toBe("pong");

      const merged = mergeRpcContributionGroups(
        RpcGroup.make(),
        product.rpc,
      ) as unknown as RpcGroup.RpcGroup<
        Rpc.AddMiddleware<typeof ping, typeof RpcScopeAuthorization>
      >;
      const client = yield* RpcTest.makeClient(merged).pipe(
        Effect.provide(
          Layer.merge(
            rpcContributionHandlersLayer(product.rpc, {
              currentSessionId: AuthSessionId.make("test"),
            }) as Layer.Layer<Rpc.ToHandler<typeof ping>>,
            RpcAuthorization.layer(
              [AuthOrchestrationReadScope],
              undefined,
              rpcContributionScopes(product.rpc),
            ),
          ),
        ),
      );
      expect(yield* client["dummy.ping"]()).toBe("pong");

      // The scope the contribution declares is the one the transport enforces.
      const unauthorized = yield* RpcTest.makeClient(merged).pipe(
        Effect.provide(
          Layer.merge(
            rpcContributionHandlersLayer(product.rpc, {
              currentSessionId: AuthSessionId.make("test"),
            }) as Layer.Layer<Rpc.ToHandler<typeof ping>>,
            RpcAuthorization.layer([], undefined, rpcContributionScopes(product.rpc)),
          ),
        ),
      );
      expect(
        yield* unauthorized["dummy.ping"]().pipe(
          Effect.flip,
          Effect.map((error) => error as { _tag: string; requiredScope?: string }),
        ),
      ).toMatchObject({
        _tag: "EnvironmentAuthorizationError",
        requiredScope: AuthOrchestrationReadScope,
      });
    }
    expect(
      yield* sql`SELECT version FROM feature_migration_history WHERE namespace = 'dummy'`,
    ).toEqual([{ version: 1 }]);
    expect(yield* sql`SELECT * FROM effect_sql_migrations`).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(SQLite.layer({ filename: ":memory:" }))),
);
