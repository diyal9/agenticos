"use client";

import { toast } from "sonner";
import { getErrorMessage } from "@/lib/api-error";
import { useProjectTasks, useBeginTaskWork } from "@/hooks/use-project-tasks";
import { useTranslations } from "next-intl";
import { ListTodo } from "lucide-react";
import { TableDetail } from "@/components/tables/table-detail";
import { ListCard, ListCardEmpty } from "@/components/ui";
import { LoadingState } from "@/components/states";
import { useDurableTasks } from "@/hooks/use-durable-tasks";
import type { Project } from "@/types/projects";

/**
 * The project's task board, shown in place: the same table `/tables/<id>`
 * opens, without its own header. A project with no board yet offers to start
 * one only when the project task endpoint grants creation.
 */
export function ProjectTasks({
  project,
  onOpenTask,
}: {
  project: Project;
  onOpenTask?: (taskId: string) => void;
}) {
  const t = useTranslations("durableTasks");
  const errors = useTranslations("errors");
  const begin = useBeginTaskWork();
  const { ensure } = useDurableTasks(undefined, 0, { loadBoards: false });
  const boardQuery = useProjectTasks(project.id);
  const board = boardQuery.data?.board;

  if (board)
    return (
      <TableDetail
        id={board.table_id}
        embedded
        projectTaskBoard={board}
        onOpenTask={
          onOpenTask
            ? (taskId, { created }) => {
                if (!created) {
                  onOpenTask(taskId);
                  return;
                }
                boardQuery.refresh();
                begin.mutate(taskId, {
                  onSuccess: () => onOpenTask(taskId),
                  onError: (error) => {
                    toast.error(getErrorMessage(error, errors));
                    onOpenTask(taskId);
                  },
                });
              }
            : undefined
        }
      />
    );
  const canStart = boardQuery.data?.can_create === true;
  return (
    <ListCard
      namedByPage
      fill
      title={t("tasks")}
      empty={!boardQuery.isLoading && !boardQuery.error}
    >
      {boardQuery.isLoading ? (
        <LoadingState variant="skeleton-list" rows={4} />
      ) : boardQuery.error ? (
        <ListCardEmpty error={boardQuery.error} onRetry={() => void boardQuery.refetch()} />
      ) : (
        <ListCardEmpty
          icon={ListTodo}
          title={t("empty")}
          cta={
            canStart && !ensure.isPending
              ? {
                  label: t("startBoard"),
                  onClick: () =>
                    ensure.mutate(
                      { kind: "project", id: project.id },
                      { onSuccess: () => void boardQuery.refetch() },
                    ),
                }
              : undefined
          }
        />
      )}
    </ListCard>
  );
}
