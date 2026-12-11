"use client";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowLeft, Plus, Search } from "lucide-react";
import { Button, Input, Textarea, Label } from "@/components/ui";
import { ErrorState, LoadingState } from "@/components/states";
import { useProjectTasks } from "@/hooks/use-project-tasks";
import { useUrlState } from "@/hooks/use-url-state";
import { clientUuid } from "@/lib/ids";
import { getErrorMessage } from "@/lib/api-error";
import type { Project } from "@/types/projects";
import type { TaskStatus } from "@/lib/tasks-api";
import { ProjectTaskWorkspace } from "./project-task-workspace";

export function ProjectTaskSurface({
  project,
  listOnly = false,
}: {
  project: Project;
  listOnly?: boolean;
}) {
  const [taskId, setTaskId] = useUrlState("task");
  const [, setTab] = useUrlState("tab");
  const [, setTaskRun] = useUrlState("taskRun");
  const selectTask = (id: string | null) => {
    setTaskRun(null);
    setTaskId(id);
    if (id) setTab("chats");
  };
  return !listOnly && taskId && taskId !== "new" ? (
    <ProjectTaskWorkspace
      key={taskId}
      project={project}
      taskId={taskId}
      onBack={() => selectTask(null)}
    />
  ) : (
    <TaskList
      key={project.id}
      project={project}
      creating={!listOnly && taskId === "new"}
      onSelect={selectTask}
    />
  );
}
function TaskList({
  project,
  creating,
  onSelect,
}: {
  project: Project;
  creating: boolean;
  onSelect: (id: string | null) => void;
}) {
  const t = useTranslations("projects.taskWorkspace");
  const tasks = useTranslations("durableTasks");
  const errors = useTranslations("errors");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<TaskStatus | "all">("all");
  const [skip, setSkip] = useState(0);
  const query = useProjectTasks(project.id, skip, {
    q: search,
    status: status === "all" ? undefined : status,
  });
  const rows = query.data?.items ?? [];
  const failure = query.error ? (
    <ErrorState
      description={getErrorMessage(query.error, errors)}
      cta={{ label: tasks("retry"), onClick: () => void query.refetch() }}
    />
  ) : null;
  if (creating) {
    if (query.isLoading) return <LoadingState variant="skeleton-list" rows={4} />;
    if (query.error) return failure;
    return query.data?.can_create ? (
      <NewTask projectId={project.id} onCancel={() => onSelect(null)} onCreated={onSelect} />
    ) : (
      <ErrorState description={errors("forbidden")} />
    );
  }
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2" aria-label={tasks("tasks")}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="border-input bg-field touch:h-11 flex h-8 min-w-0 flex-1 items-center overflow-hidden rounded-lg border max-md:h-11 sm:max-w-sm">
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden
              className="text-muted-foreground absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2"
            />
            <Input
              className="touch:min-h-11 h-8 min-h-8 rounded-none border-0 bg-transparent py-1 ps-8 max-md:min-h-11 md:text-[13px]"
              aria-label={t("search")}
              placeholder={t("search")}
              value={search}
              maxLength={160}
              onChange={(e) => {
                setSearch(e.target.value);
                setSkip(0);
              }}
            />
          </div>
          <select
            className="border-input focus-visible:outline-ring touch:min-h-11 h-8 min-h-8 w-28 shrink-0 border-0 border-l bg-transparent px-2 text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2 max-md:min-h-11 max-md:text-base"
            aria-label={t("filterStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as TaskStatus | "all");
              setSkip(0);
            }}
          >
            <option value="all">{t("allStatuses")}</option>
            {(
              [
                "planned",
                "in_progress",
                "waiting_for_user",
                "blocked",
                "done",
                "cancelled",
              ] as const
            ).map((value) => (
              <option key={value} value={value}>
                {tasks("status." + value)}
              </option>
            ))}
          </select>
        </div>
        {!query.isLoading && !query.error && query.data?.can_create && (
          <Button
            variant="outline"
            size="sm"
            className="touch:min-h-11 h-8 shrink-0 rounded-lg max-md:min-h-11 sm:ms-auto"
            onClick={() => onSelect("new")}
          >
            <Plus className="size-3.5" aria-hidden />
            {tasks("newTask")}
          </Button>
        )}
      </div>
      <div className="min-h-0 overflow-auto rounded-xl border">
        {query.isLoading ? (
          <LoadingState variant="skeleton-list" rows={4} />
        ) : query.error ? (
          failure
        ) : rows.length ? (
          <ul className="divide-y">
            {rows.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  onClick={() => onSelect(task.id)}
                  className="hover:bg-muted/50 focus-visible:outline-ring flex min-h-16 w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-start focus-visible:outline-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{task.title}</span>
                    {task.description && (
                      <span className="text-muted-foreground block truncate text-sm">
                        {task.description}
                      </span>
                    )}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    {tasks("status." + task.status)}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {tasks("nextActor." + task.next_actor)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground px-4 py-10 text-center text-sm">
            {search.trim() || status !== "all" ? t("noMatches") : tasks("empty")}
          </p>
        )}
      </div>
      {!query.isLoading && !query.error && (skip > 0 || query.data?.has_more) && (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={skip === 0}
            onClick={() => setSkip(Math.max(0, skip - 50))}
          >
            {tasks("previous")}
          </Button>
          <Button
            variant="outline"
            disabled={!query.data?.has_more}
            onClick={() => setSkip(skip + 50)}
          >
            {tasks("next")}
          </Button>
        </div>
      )}
    </section>
  );
}
function NewTask({
  projectId,
  onCreated,
  onCancel,
}: {
  projectId: string;
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const tasks = useTranslations("durableTasks");
  const t = useTranslations("projects.taskWorkspace");
  const errors = useTranslations("errors");
  const id = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [externalId] = useState(clientUuid);
  const query = useProjectTasks(projectId);
  return (
    <form
      className="mx-auto w-full max-w-2xl space-y-5 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim())
          query.create.mutate(
            { title: title.trim(), description, external_id: externalId },
            {
              onSuccess: (task) =>
                query.begin.mutate(task.id, {
                  onSuccess: () => onCreated(task.id),
                  onError: (error) => {
                    toast.error(getErrorMessage(error, errors));
                    onCreated(task.id);
                  },
                }),
            },
          );
      }}
    >
      <Button type="button" variant="ghost" onClick={onCancel}>
        <ArrowLeft className="size-4" aria-hidden />
        {t("back")}
      </Button>
      <h2 className="text-xl font-semibold">{tasks("newTask")}</h2>
      <p className="text-muted-foreground text-sm">{t("createHint")}</p>
      <div className="space-y-2">
        <Label htmlFor={id + "-title"}>{tasks("title")}</Label>
        <Input
          id={id + "-title"}
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={160}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={id + "-description"}>{tasks("description")}</Label>
        <Textarea
          id={id + "-description"}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={9000}
          rows={5}
        />
      </div>
      {query.create.error && (
        <ErrorState description={getErrorMessage(query.create.error, errors)} />
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {tasks("cancel")}
        </Button>
        <Button
          type="submit"
          disabled={!title.trim() || query.create.isPending || query.begin.isPending}
        >
          {query.create.isPending || query.begin.isPending ? tasks("saving") : tasks("create")}
        </Button>
      </div>
    </form>
  );
}
