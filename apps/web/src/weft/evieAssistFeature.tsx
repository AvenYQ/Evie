import { EvieAssistRpcGroup } from "@t3tools/shared/evieAssistContracts";
import { lazy, Suspense } from "react";

import { defineExperimentalWebFeature } from "../product/WebFeature";

const LazyEvieAssistTitleCoordinator = lazy(() =>
  import("./EvieAssistTitleCoordinator").then((module) => ({
    default: module.EvieAssistTitleCoordinator,
  })),
);

function EvieAssistTitleCoordinatorSlot() {
  return (
    <Suspense fallback={null}>
      <LazyEvieAssistTitleCoordinator />
    </Suspense>
  );
}

export const EVIE_ASSIST_WEB_FEATURE = defineExperimentalWebFeature({
  id: "evie.assist",
  version: 1,
  rpcGroups: [EvieAssistRpcGroup],
  coordinator: EvieAssistTitleCoordinatorSlot,
});
