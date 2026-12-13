// oxlint-disable effecttsgo/node-builtin-import -- Prepare settings from the source file and private SQLite snapshot.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { canonical, within } from "./evieImportPaths.ts";
import { EVIE_LEGACY_T3_HOME_DIRECTORY_NAME } from "@t3tools/shared/evieIdentity";
import * as NodeURL from "node:url";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function disableImportedProjectPull(filename: string, settingsPath: string) {
  using db = new NodeSqlite.DatabaseSync(filename, { readOnly: true });
  const ids = new Set<string>();
  if (
    db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projection_projects'")
      .get()
  ) {
    for (const row of db.prepare("SELECT project_id FROM projection_projects").iterate()) {
      ids.add(String(row.project_id));
    }
  }
  if (
    db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='orchestration_v2_projection_threads'",
      )
      .get()
  ) {
    for (const row of db
      .prepare(
        "SELECT DISTINCT project_id FROM orchestration_v2_projection_threads WHERE project_id IS NOT NULL",
      )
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
  if (!record(overrides) || !record(legacy))
    throw new Error("Invalid project overrides in settings.json");
  for (const id of [...Object.keys(overrides), ...Object.keys(legacy)]) ids.add(id);
  if (ids.size === 0) return;
  settings.projectSettingsOverrides = Object.fromEntries(
    Array.from(ids, (id) => {
      const entry = Object.hasOwn(overrides, id) ? overrides[id] : {};
      return [id, { ...(record(entry) ? entry : {}), defaultAutoPull: false }];
    }),
  );
  settings.projectAutoPullOverrides = Object.fromEntries(Array.from(ids, (id) => [id, false]));
  NodeFS.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), { mode: 0o600 });
}

// Match credential field names independent of case/separators, including provider
// environment entries where the name and secret value live in separate properties.
function credentialField(key: string) {
  const name = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return (
    /apikey|managementkey|accesskey|privatekey|signingkey|sessionkey|password|passwd|credential|secret|authorization|authentication|^auth(?!or)|oauth|cookie|bearer|loginmethod|^login$|tokens?$/.test(
      name,
    ) && !/(?:permillion|budget|max|limit|contextwindow)tokens$/.test(name)
  );
}

export function copySettings(source: string, destination: string, home: string) {
  if (!NodeFS.lstatSync(source, { throwIfNoEntry: false })?.isFile()) return;
  const sourceHome = NodePath.join(home, EVIE_LEGACY_T3_HOME_DIRECTORY_NAME);
  const official = canonical(sourceHome);
  function clean(value: unknown): unknown {
    if (typeof value === "string") {
      let path = value.trim();
      if (path.startsWith("file:") && URL.canParse(path)) path = NodeURL.fileURLToPath(path);
      if (path.startsWith("~/") || path.startsWith("~\\"))
        path = NodePath.join(home, path.slice(2));
      if (
        NodePath.isAbsolute(path) &&
        (within(sourceHome, path) || within(official, path) || within(official, canonical(path)))
      )
        return undefined;
    } else if (Array.isArray(value)) {
      return value.map(clean).filter((entry) => entry !== undefined);
    } else if (record(value)) {
      if (
        value.sensitive === true ||
        value.valueRedacted === true ||
        (typeof value.name === "string" &&
          ("value" in value || "secret" in value) &&
          (credentialField(value.name) || "secret" in value))
      )
        return undefined;
      const entries = Object.entries(value).filter(([key]) => !credentialField(key));
      return Object.fromEntries(entries.map(([key, child]) => [key, clean(child)]));
    }
    return value;
  }
  const settings: unknown = JSON.parse(NodeFS.readFileSync(source, "utf8"));
  if (!record(settings)) throw new Error("Invalid imported settings.json");
  NodeFS.writeFileSync(destination, JSON.stringify(clean(settings), null, 2), { mode: 0o600 });
}
