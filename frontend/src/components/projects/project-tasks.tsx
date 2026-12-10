"use client";

import type { ReactNode } from "react";
import { ProjectTrackingControl } from "./project-tracking-control";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/api-error";
import { useProjectTasks, useBeginTaskWork } from "@/hooks/use-project-tasks";
import { useTranslations } from "next-intl";
import { ListTodo, MoreHorizontal } from "lucide-react";
import { TableDetail } from "@/components/tables/table-detail";
import {
  ListCard,
  ListCardEmpty,
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
} from "@/components/ui";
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
  const tableCopy = useTranslations("pages.tables.detail");
  const withTracking = (content: (item: ReactNode) => ReactNode) =>
    project.can_use ? (
      <ProjectTrackingControl project={project} onCreated={() => boardQuery.refresh()}>
        {content}
      </ProjectTrackingControl>
    ) : (
      content(null)
    );
  const begin = useBeginTaskWork();
  const { ensure } = useDurableTasks(undefined, 0, { loadBoards: false });
  const boardQuery = useProjectTasks(project.id);
  const board = boardQuery.data?.board;

  if (board)
    return withTracking((trackingItem) => (
      <TableDetail
        id={board.table_id}
        embedded
        presentation="project"
        projectMenuItems={trackingItem}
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
    ));
  const canStart = boardQuery.data?.can_create === true;
  return withTracking((trackingItem) => (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {trackingItem && (
        <div className="flex justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="touch:min-h-11 touch:min-w-11 size-9"
                aria-label={tableCopy("more")}
              >
                <MoreHorizontal className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{trackingItem}</DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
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
    </div>
  ));
}
