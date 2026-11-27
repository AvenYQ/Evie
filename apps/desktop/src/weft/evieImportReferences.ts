// @effect-diagnostics nodeBuiltinImport:off -- Inspect only the private SQLite snapshot and staged attachments.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { attachmentFileExtension, inferImageExtension } from "@t3tools/shared/attachmentFileName";
import { htmlRenderFromToolItem, mcpAppFromToolItem, previewRecordingIdFromToolItem } from "@t3tools/shared/toolOutput";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function disableImportedProjectPull(filename: string, settingsPath: string) {
  using db = new NodeSqlite.DatabaseSync(filename, { readOnly: true });
  const ids = new Set<string>();
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projection_projects'").get()) {
    for (const row of db.prepare("SELECT project_id FROM projection_projects").iterate()) {
      ids.add(String(row.project_id));
    }
  }
  if (
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='orchestration_v2_projection_threads'").get()
  ) {
    for (const row of db
      .prepare("SELECT DISTINCT project_id FROM orchestration_v2_projection_threads WHERE project_id IS NOT NULL")
      .iterate()) {
      ids.add(String(row.project_id));
    }
  }
  const settings: unknown = NodeFS.existsSync(settingsPath)
    ? JSON.parse(NodeFS.readFileSync(settingsPath, "utf8"))
    : {};
  if (!record(settings)) throw new Error("Invalid imported settings.json");
  const overrides = settings.projectSettingsOverrides ?? {};
  const legacy = settings.projectAutoPullOverrides ?? {};
  if (!record(overrides) || !record(legacy)) throw new Error("Invalid project overrides in settings.json");
  for (const id of [...Object.keys(overrides), ...Object.keys(legacy)]) ids.add(id);
  if (ids.size === 0) return;
  settings.projectSettingsOverrides = Object.fromEntries(Array.from(ids, (id) => {
    const entry = Object.hasOwn(overrides, id) ? overrides[id] : {};
    return [id, { ...(record(entry) ? entry : {}), defaultAutoPull: false }];
  }));
  settings.projectAutoPullOverrides = Object.fromEntries(Array.from(ids, (id) => [id, false]));
  NodeFS.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), { mode: 0o600 });
}

export function missingSnapshotAttachments(filename: string, directory: string): string[] {
  using db = new NodeSqlite.DatabaseSync(filename, { readOnly: true });
  const missing = new Set<string>();
  const files = new Map<string, string[]>();
  if (NodeFS.existsSync(directory)) {
    for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const id = NodePath.parse(entry.name).name;
      const names = files.get(id) ?? [];
      names.push(entry.name);
      files.set(id, names);
    }
  }
  function check(ref: Record<string, unknown>) {
    if (typeof ref.id !== "string") return;
    const names = files.get(ref.id) ?? [];
    let expected: string | undefined;
    if (typeof ref.name === "string") {
      if (ref.type === "file") expected = ref.id + attachmentFileExtension(ref.name);
      if (ref.type === "image" && typeof ref.mimeType === "string") {
        expected = ref.id + inferImageExtension({ mimeType: ref.mimeType, fileName: ref.name });
      }
    }
    if (!names.some((name) => (!expected || expected === name) &&
      (typeof ref.sizeBytes !== "number" || NodeFS.statSync(NodePath.join(directory, name)).size === ref.sizeBytes))) {
      missing.add(expected ?? ref.id);
    }
  }
  function visit(value: unknown, attachmentList = false) {
    if (Array.isArray(value)) {
      for (const child of value) visit(child, attachmentList);
    } else if (record(value)) {
      if (attachmentList || ((value.type === "file" || value.type === "image") && typeof value.mimeType === "string")) check(value);
      if (typeof value.toolName === "string") {
        const item = { toolName: value.toolName, output: value.output };
        const id = htmlRenderFromToolItem(item)?.attachmentId ?? mcpAppFromToolItem(item)?.attachmentId ?? previewRecordingIdFromToolItem(item);
        if (id !== undefined) check({ id });
      }
      for (const [key, child] of Object.entries(value)) {
        if (typeof child === "object") visit(child, key === "attachments" || key === "attachmentsByQuestionId" || (attachmentList && !value.id));
      }
    }
  }
  // Inspect live read models (including guest messages, queued inputs, question
  // answers and rendered tools). Exclude soft-deleted threads whose attachments
  // were intentionally cleaned up by attachment.cleanup.
  const hasV2Threads = Boolean(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='orchestration_v2_projection_threads'").get(),
  );
  const hasV1Threads = Boolean(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projection_threads'").get(),
  );
  const columns = db.prepare(`SELECT s.name, p.name AS col FROM sqlite_schema s, pragma_table_info(s.name) p
    WHERE s.type='table' AND ((s.name GLOB 'orchestration_v2_projection_*' AND p.name='payload_json')
      OR (s.name='projection_thread_messages' AND p.name='attachments_json'))`).all();
  for (const { name, col } of columns) {
    const tableName = String(name);
    const colName = String(col);
    if (!/^\w+$/.test(tableName)) continue;
    const tableCols = new Set(
      db.prepare("SELECT name FROM pragma_table_info(?)").all(tableName).map((row) => String(row.name)),
    );
    let deletedFilter = "";
    if (tableName === "orchestration_v2_projection_threads" && tableCols.has("deleted_at")) {
      deletedFilter = " AND deleted_at IS NULL";
    } else if (tableName.startsWith("orchestration_v2_projection_") && tableCols.has("thread_id") && hasV2Threads) {
      deletedFilter = " AND thread_id NOT IN (SELECT thread_id FROM orchestration_v2_projection_threads WHERE deleted_at IS NOT NULL)";
    } else if (tableName === "projection_thread_messages" && tableCols.has("thread_id") && hasV1Threads) {
      deletedFilter = " AND thread_id NOT IN (SELECT thread_id FROM projection_threads WHERE deleted_at IS NOT NULL)";
    }
    const rows = db.prepare(`SELECT "${colName}" AS payload FROM "${tableName}" WHERE "${colName}" IS NOT NULL AND
      ('${colName}'='attachments_json' OR "${colName}" LIKE '%attach%' OR "${colName}" LIKE '%recording_stop%')${deletedFilter}`);
    for (const row of rows.iterate()) visit(JSON.parse(String(row.payload)), colName === "attachments_json");
  }
  return [...missing].sort();
}
