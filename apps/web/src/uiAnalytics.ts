/**
 * Evie 不上报使用数据。
 *
 * tasks-web 的 TasksRoute 用它记录当前视图（planner / tasks / automations）。这里只保留
 * 函数签名，函数体为空：不采集、不缓存、不发往任何服务，也没有任何第三方 SDK。
 */
type AppView = "planner" | "tasks" | "automations";

/** Records nothing: no view data leaves the browser. */
// oxlint-disable-next-line t3code/no-hookless-use-function -- Empty by design: Evie reports no usage data, and tasks-web keeps calling this name.
export function useAnalyticsView(_view: AppView): void {
  // Intentionally empty.
}
