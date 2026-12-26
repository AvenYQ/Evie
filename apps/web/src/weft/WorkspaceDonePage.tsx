import WorkspaceOverviewPage from "./WorkspaceOverviewPage";

/**
 * Legacy `/done` route entry: opens the unified Overview workbench directly on the Completed tab
 * so existing links and keyboard/history navigation land seamlessly in the split view.
 */
export default function WorkspaceDonePage() {
  return <WorkspaceOverviewPage initialBucket="done" />;
}
