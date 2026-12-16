import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ScopedProjectRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CircleCheckBigIcon,
  FolderIcon,
  PlayIcon,
  PlusIcon,
  StickyNoteIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { EnvironmentMachineIcon } from "../components/EnvironmentMachineIcon";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { cn } from "../lib/utils";
import { filterPublicProjects, useSidebarProjectClaims } from "../product/sidebarProjectClaims";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import type { Project } from "../types";
import {
  addEvieTodo,
  clearCompletedEvieTodos,
  removeEvieTodo,
  toggleEvieTodo,
  updateEvieTodo,
  useEvieTodos,
  type EvieTodoItem,
} from "./evieTodoStore";
import { useWeftMessages } from "./i18n";
import { useSidebarDeviceSplit, type SidebarSplitDevice } from "./sidebarDeviceSplit";

type TodoFilterTab = "open" | "completed";
type TodoGroupMode = "time" | "project";

function projectRefKey(ref: ScopedProjectRef | null): string {
  return ref ? `${ref.environmentId}:${ref.projectId}` : "";
}

function parseProjectRefKey(key: string): ScopedProjectRef | null {
  if (!key) return null;
  const separator = key.indexOf(":");
  if (separator <= 0 || separator === key.length - 1) return null;
  return {
    environmentId: key.slice(0, separator) as EnvironmentId,
    projectId: key.slice(separator + 1) as ProjectId,
  };
}

function TodoRow(props: {
  readonly item: EvieTodoItem;
  readonly project: Project | null;
  readonly device: SidebarSplitDevice | null;
  readonly showDeviceName: boolean;
  readonly hasLiveLinkedThread: boolean;
  readonly canStartThread: boolean;
  readonly onToggle: () => void;
  readonly onUpdateTitle: (title: string) => void;
  readonly onStartOrOpenThread: () => void;
  readonly onDelete: () => void;
}) {
  const t = useWeftMessages();
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(props.item.title);

  const commitEdit = () => {
    const trimmed = draftTitle.trim();
    if (trimmed.length > 0 && trimmed !== props.item.title) {
      props.onUpdateTitle(trimmed);
    } else {
      setDraftTitle(props.item.title);
    }
    setEditing(false);
  };

  return (
    <li
      data-testid={`todo-row-${props.item.id}`}
      className="group/todo flex items-start gap-3 px-4 py-3 transition-colors hover:bg-accent/35"
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={props.item.completed}
        aria-label={props.item.title}
        onClick={props.onToggle}
        className={cn(
          "mt-0.5 flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors",
          props.item.completed
            ? "border-foreground/30 bg-foreground/85 text-background"
            : "border-muted-foreground/45 bg-transparent hover:border-foreground/60",
        )}
      >
        {props.item.completed ? (
          <CheckIcon className="size-3" strokeWidth={2.75} aria-hidden />
        ) : null}
      </button>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {editing ? (
          <input
            type="text"
            autoFocus
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitEdit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setDraftTitle(props.item.title);
                setEditing(false);
              }
            }}
            className="w-full rounded-md bg-background px-2 py-0.5 text-sm text-foreground ring-1 ring-ring outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraftTitle(props.item.title);
              setEditing(true);
            }}
            className={cn(
              "w-full cursor-text text-left text-sm leading-snug break-words outline-none",
              props.item.completed
                ? "text-muted-foreground line-through decoration-muted-foreground/50"
                : "text-foreground",
            )}
          >
            {props.item.title}
          </button>
        )}

        {props.item.note.length > 0 ? (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {props.item.note}
          </p>
        ) : null}

        {props.project || props.hasLiveLinkedThread ? (
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-2xs text-muted-foreground">
            {props.project ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex size-3.5 items-center justify-center">
                  <ProjectFavicon project={props.project} />
                </span>
                <span>{props.project.title}</span>
                {props.showDeviceName && props.device ? (
                  <>
                    <span aria-hidden className="opacity-45">
                      ·
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <EnvironmentMachineIcon
                        kind={props.device.machine}
                        className="size-3 opacity-70"
                      />
                      {props.device.label}
                    </span>
                  </>
                ) : null}
              </span>
            ) : null}
            {props.hasLiveLinkedThread ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-3xs text-muted-foreground">
                {t.todosLinkedBadge}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/todo:opacity-100 sm:group-focus-within/todo:opacity-100">
        {props.hasLiveLinkedThread ? (
          <Button type="button" size="xs" variant="outline" onClick={props.onStartOrOpenThread}>
            {t.todosOpenThread}
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Button>
        ) : props.canStartThread && !props.item.completed ? (
          <Button type="button" size="xs" variant="outline" onClick={props.onStartOrOpenThread}>
            <PlayIcon className="size-3" aria-hidden />
            {t.todosStartThread}
          </Button>
        ) : null}
        <button
          type="button"
          aria-label={t.todosDelete}
          onClick={props.onDelete}
          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground/75 transition-colors hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2Icon className="size-3.5" aria-hidden />
        </button>
      </div>
    </li>
  );
}

export default function WorkspaceTodosPage() {
  const t = useWeftMessages();
  const navigate = useNavigate();
  const { handleNewThread, defaultProjectRef } = useHandleNewThread();
  const todos = useEvieTodos();
  const deviceSplit = useSidebarDeviceSplit();
  const allProjects = useProjects();
  const serverConfigs = useServerConfigs();
  const projectClaims = useSidebarProjectClaims();
  const projects = filterPublicProjects(allProjects, projectClaims, serverConfigs).filter(
    (project) => project.archivedAt == null && !project.isScratch,
  );
  const threads = useQuietThreadShells();

  const [tab, setTab] = useState<TodoFilterTab>("open");
  const [groupMode, setGroupMode] = useState<TodoGroupMode>("time");
  const [titleInput, setTitleInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [showNoteInput, setShowNoteInput] = useState(false);
  const [selectedProjectKey, setSelectedProjectKey] = useState("");

  const deviceById = new Map(
    deviceSplit.allDevices.map((device) => [device.environmentId, device] as const),
  );
  const projectByKey = new Map<string, Project>(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const liveThreadKeys = new Set(
    threads
      .filter((thread) => thread.archivedAt == null)
      .map((thread) => `${thread.environmentId}:${thread.id}`),
  );

  // Order project options by device order (primary first, then remote devices), then title.
  const deviceOrderIndex = new Map(
    deviceSplit.allDevices.map((device, index) => [device.environmentId, index] as const),
  );
  const orderedProjects = projects.toSorted((left, right) => {
    const devDiff =
      (deviceOrderIndex.get(left.environmentId) ?? 999) -
      (deviceOrderIndex.get(right.environmentId) ?? 999);
    if (devDiff !== 0) return devDiff;
    return left.title.localeCompare(right.title);
  });

  const openTodos = todos.filter((item) => !item.completed);
  const completedTodos = todos.filter((item) => item.completed);
  const visibleTodos = tab === "open" ? openTodos : completedTodos;

  const submitTodo = () => {
    const created = addEvieTodo({
      title: titleInput,
      note: showNoteInput ? noteInput : "",
      projectRef: parseProjectRefKey(selectedProjectKey),
    });
    if (!created) return;
    setTitleInput("");
    setNoteInput("");
    setShowNoteInput(false);
    if (tab !== "open") setTab("open");
  };

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitTodo();
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && event.shiftKey) {
      event.preventDefault();
      setShowNoteInput(true);
    }
  };

  const startOrOpenThreadForTodo = async (item: EvieTodoItem) => {
    if (
      item.linkedThreadRef &&
      liveThreadKeys.has(`${item.linkedThreadRef.environmentId}:${item.linkedThreadRef.threadId}`)
    ) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: item.linkedThreadRef.environmentId,
          threadId: item.linkedThreadRef.threadId,
        },
      });
      return;
    }

    const fallbackProject = orderedProjects[0]
      ? scopeProjectRef(orderedProjects[0].environmentId, orderedProjects[0].id)
      : null;
    const targetRef = item.projectRef ?? defaultProjectRef ?? fallbackProject;
    if (!targetRef) return;

    const prompt = item.note.length > 0 ? `${item.title}\n\n${item.note}` : item.title;
    const opened = await handleNewThread(targetRef, { prompt });
    if (opened?.threadId) {
      updateEvieTodo(item.id, {
        linkedThreadRef: {
          environmentId: targetRef.environmentId,
          threadId: opened.threadId,
        },
      });
    }
  };

  const groupedSections: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly project: Project | null;
    readonly device: SidebarSplitDevice | null;
    readonly items: ReadonlyArray<EvieTodoItem>;
  }> = (() => {
    if (groupMode === "time") {
      return visibleTodos.length > 0
        ? [{ key: "all", label: "", project: null, device: null, items: visibleTodos }]
        : [];
    }
    const buckets = new Map<string, EvieTodoItem[]>();
    for (const item of visibleTodos) {
      const key = projectRefKey(item.projectRef) || "__unassigned__";
      const existing = buckets.get(key);
      if (existing) existing.push(item);
      else buckets.set(key, [item]);
    }
    return [...buckets.entries()].map(([key, items]) => {
      const project = key === "__unassigned__" ? null : (projectByKey.get(key) ?? null);
      const device = project ? (deviceById.get(project.environmentId) ?? null) : null;
      return {
        key,
        label: project ? project.title : t.todosUnassignedGroup,
        project,
        device,
        items,
      };
    });
  })();

  const canStartAnyThread = defaultProjectRef !== null || orderedProjects.length > 0;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none isolate">
      <div
        data-testid="workspace-todos-page"
        className="flex min-h-0 min-w-0 flex-1 flex-col text-foreground"
      >
        <WorkspacePageHeader
          electron={isElectron}
          className="justify-between gap-3 border-b border-border/60"
        >
          <div className="flex min-w-0 items-center gap-3 [-webkit-app-region:no-drag]">
            <h1 className="truncate text-sm font-medium text-foreground">{t.todosTitle}</h1>
            <div
              role="tablist"
              aria-label={t.todosTitle}
              className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted/60 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "open"}
                data-testid="todos-tab-open"
                onClick={() => setTab("open")}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 text-xs tabular-nums transition-colors",
                  tab === "open"
                    ? "bg-background font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t.todosFilterOpen(openTodos.length)}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "completed"}
                data-testid="todos-tab-completed"
                onClick={() => setTab("completed")}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 text-xs tabular-nums transition-colors",
                  tab === "completed"
                    ? "bg-background font-medium text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t.todosFilterCompleted(completedTodos.length)}
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 [-webkit-app-region:no-drag]">
            {tab === "completed" && completedTodos.length > 0 ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                onClick={clearCompletedEvieTodos}
              >
                {t.todosClearCompleted}
              </Button>
            ) : null}
            <div className="flex items-center gap-0.5 rounded-lg bg-muted/60 p-0.5">
              {(
                [
                  ["time", t.todosGroupByTime],
                  ["project", t.todosGroupByProject],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setGroupMode(mode)}
                  className={cn(
                    "cursor-pointer rounded-md px-2 py-1 text-xs transition-colors",
                    groupMode === mode
                      ? "bg-background font-medium text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </WorkspacePageHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 scrollbar-gutter-both sm:px-8">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
            <form
              onSubmit={onFormSubmit}
              data-testid="todos-capture-form"
              className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-card/60 p-3 transition-colors focus-within:border-foreground/25"
            >
              <input
                type="text"
                data-testid="todos-title-input"
                value={titleInput}
                onChange={(event) => setTitleInput(event.target.value)}
                onKeyDown={onInputKeyDown}
                placeholder={t.todosPlaceholder}
                className="w-full bg-transparent px-1 py-0.5 text-sm text-foreground placeholder:text-muted-foreground/75 outline-none"
              />

              {showNoteInput ? (
                <textarea
                  rows={2}
                  data-testid="todos-note-input"
                  value={noteInput}
                  onChange={(event) => setNoteInput(event.target.value)}
                  placeholder={t.todosNotePlaceholder}
                  className="w-full resize-none rounded-lg border border-border/60 bg-background/60 px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/75 outline-none focus:border-foreground/25"
                />
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/70 px-2 py-1 text-xs text-muted-foreground">
                    <FolderIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                    <select
                      aria-label={t.todosNoProject}
                      data-testid="todos-project-select"
                      value={selectedProjectKey}
                      onChange={(event) => setSelectedProjectKey(event.target.value)}
                      className="max-w-52 cursor-pointer bg-transparent text-xs text-foreground outline-none"
                    >
                      <option value="">{t.todosNoProject}</option>
                      {orderedProjects.map((project) => {
                        const device = deviceById.get(project.environmentId);
                        const optionLabel =
                          deviceSplit.isSplit && device
                            ? `${project.title} · ${device.label}`
                            : project.title;
                        return (
                          <option
                            key={`${project.environmentId}:${project.id}`}
                            value={`${project.environmentId}:${project.id}`}
                          >
                            {optionLabel}
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowNoteInput((value) => !value)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                  >
                    <StickyNoteIcon className="size-3.5 opacity-75" aria-hidden />
                    {showNoteInput ? t.todosHideNoteToggle : t.todosAddNoteToggle}
                  </button>
                </div>

                <Button
                  type="submit"
                  size="xs"
                  disabled={titleInput.trim().length === 0}
                  data-testid="todos-add-button"
                >
                  <PlusIcon className="size-3.5" aria-hidden />
                  {t.todosAddButton}
                </Button>
              </div>
            </form>

            {groupedSections.length === 0 ? (
              <div
                data-testid="todos-empty-state"
                className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-border/75 px-6 py-16 text-center"
              >
                <div className="flex size-10 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                  <CircleCheckBigIcon className="size-5" aria-hidden />
                </div>
                <p className="text-sm font-medium text-foreground">
                  {tab === "completed" ? t.todosCompletedEmpty : t.todosEmptyTitle}
                </p>
                {tab === "open" ? (
                  <p className="max-w-sm text-xs text-muted-foreground">{t.todosEmptyDesc}</p>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                {groupedSections.map((section) => (
                  <section key={section.key} className="flex flex-col gap-2">
                    {section.label ? (
                      <div className="flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
                        {section.project ? (
                          <span className="inline-flex size-4 items-center justify-center">
                            <ProjectFavicon project={section.project} />
                          </span>
                        ) : null}
                        <span>{section.label}</span>
                        {deviceSplit.isSplit && section.device ? (
                          <span className="inline-flex items-center gap-1 font-normal opacity-75">
                            ·
                            <EnvironmentMachineIcon
                              kind={section.device.machine}
                              className="size-3"
                            />
                            {section.device.label}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <ul className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/80 bg-card/55">
                      {section.items.map((item) => {
                        const project = item.projectRef
                          ? (projectByKey.get(projectRefKey(item.projectRef)) ?? null)
                          : null;
                        const device = item.projectRef
                          ? (deviceById.get(item.projectRef.environmentId) ?? null)
                          : null;
                        const hasLiveLinkedThread =
                          item.linkedThreadRef !== null &&
                          liveThreadKeys.has(
                            `${item.linkedThreadRef.environmentId}:${item.linkedThreadRef.threadId}`,
                          );
                        return (
                          <TodoRow
                            key={item.id}
                            item={item}
                            project={project}
                            device={device}
                            showDeviceName={deviceSplit.isSplit}
                            hasLiveLinkedThread={hasLiveLinkedThread}
                            canStartThread={canStartAnyThread || item.projectRef !== null}
                            onToggle={() => toggleEvieTodo(item.id)}
                            onUpdateTitle={(title) => updateEvieTodo(item.id, { title })}
                            onStartOrOpenThread={() => void startOrOpenThreadForTodo(item)}
                            onDelete={() => removeEvieTodo(item.id)}
                          />
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
