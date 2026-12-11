"use client";

import { use } from "react";
import Link from "next/link";
import { ChevronRight, Compass, ListTodo, Network, MoreHorizontal } from "lucide-react";
import { DocumentIcon as Files } from "@/components/icons/product-icons";
import { useTranslations } from "next-intl";

import { ProjectResources } from "@/components/projects/project-resources";
import { ProjectInviteButton } from "@/components/projects/project-invite-button";
import { ProjectApps } from "@/components/projects/project-apps";
import { ProjectChats } from "@/components/projects/project-chats";
import { ProjectTaskSurface } from "@/components/projects/project-task-surface";
import { ProductionWorkbench } from "@/components/projects/production-workbench";
import { ProjectWorkflowPanel } from "@/components/projects/project-workflow-panel";
import {
  projectSection,
  resolveProjectView,
} from "@/components/projects/project-workspace-navigation";

import { FileExplorer } from "@/components/sandboxes/workspace-explorer";
import { Skeleton } from "@/components/ui/skeleton";
import { ProjectFiles } from "@/components/projects/project-files";
import { ProjectTasks } from "@/components/projects/project-tasks";
import { ProjectSettings } from "@/components/projects/project-settings";
import { ShareResourceButton } from "@/components/sharing/share-resource-button";
import { AudienceChip } from "@/components/sharing/audience-chip";
import { ErrorState, LoadingState } from "@/components/states";
import { ResourceUnavailable } from "@/components/states/resource-unavailable";
import {
  Button,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui";
import { useUrlState } from "@/hooks";
import { useProject } from "@/hooks/use-projects";

import { useUnsavedChangesStore } from "@/stores/unsaved-changes-store";
import { useOnboardingStore } from "@/stores/onboarding-store";
import { pageHasSteps } from "@/lib/onboarding/tour";
import { ApiError, getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";

/**
 * One project: its chats, its tasks, the files every agent in it shares, and the
 * instructions they all read. The tab is in the address, so "look at the files
 * in Launch" is a link.
 */
export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations("projects");
  const tErrors = useTranslations("errors");
  const taskLabels = useTranslations("durableTasks");
  const taskWorkspace = useTranslations("projects.taskWorkspace");
  const tNav = useTranslations("nav");
  const dashboard = useTranslations("dashboard");
  const onboarding = useTranslations("onboarding");
  const start = useTranslations("start");
  const openPage = useOnboardingStore((state) => state.openPage);
  const tw = useTranslations("projects.workspaceV2");
  const { project, isLoading, error, refetch } = useProject(id);
  const [tabParam, setTabParam] = useUrlState("tab");
  const [, setTask] = useUrlState("task");
  const [, setTaskRun] = useUrlState("taskRun");
  const openTask = (taskId: string) => {
    setTaskRun(null);
    setTask(taskId);
    setTabParam("chats");
  };
  const canUseProjectWorkflow = project?.can_use === true;
  const tab = resolveProjectView(tabParam, project?.can_use === true);
  const section = projectSection(tab);
  const navigate = (value: string) => {
    useUnsavedChangesStore.getState().leave(() => setTabParam(value), [`project-settings:${id}`]);
  };

  // A missing or private project is a way back to the list, not "Something went
  // wrong" with nowhere to go.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
    return <ResourceUnavailable back={ROUTES.PROJECTS} label={tNav("allProjects")} />;
  }
  if (error || (project === null && !isLoading)) {
    return (
      <ErrorState
        description={getErrorMessage(error, tErrors)}
        cta={{ label: taskLabels("retry"), onClick: () => void refetch() }}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden pb-4">
      <h1 className="sr-only">{project?.name ?? t("title")}</h1>
      <header className="flex min-h-9 shrink-0 items-center justify-between gap-3">
        <nav aria-label={dashboard("breadcrumb")} className="min-w-0">
          <ol className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
            <li className="shrink-0">
              <Link
                href={ROUTES.PROJECTS}
                className="hover:text-foreground touch:min-h-11 focus-visible:outline-ring inline-flex items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {t("title")}
              </Link>
            </li>
            <li className="flex min-w-0 items-center gap-1.5">
              <ChevronRight className="size-3 shrink-0" aria-hidden />
              {project ? (
                <span
                  aria-current="page"
                  className="text-foreground truncate font-medium"
                  title={project.name}
                >
                  {project.name}
                </span>
              ) : (
                <Skeleton className="h-4 w-32" />
              )}
            </li>
          </ol>
        </nav>
        <div className="shrink-0">
          {project ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="max-md:size-11"
                  aria-label={tw("projectMenu")}
                  data-tour="project-options"
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel className="max-w-72 space-y-2 font-normal">
                  <AudienceChip visibility={project.visibility} groups={project.shared_groups} />
                  {project.description && (
                    <p className="text-muted-foreground text-xs whitespace-pre-wrap">
                      {project.description}
                    </p>
                  )}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate("access")}>
                  {tw("members")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => navigate("resources")}
                  data-tour="project-tab-resources"
                >
                  {t("resources.title")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate("legacyChats")}>
                  {t("taskWorkspace.legacyChats")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate("taskTable")}>
                  {taskLabels("openTable")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate("production")}>
                  {tw("milestones")}
                </DropdownMenuItem>{" "}
                <DropdownMenuItem onSelect={() => navigate("settings")}>
                  {tNav("settings")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {pageHasSteps(`${ROUTES.PROJECTS}/${id}`) && (
                  <DropdownMenuItem onSelect={() => requestAnimationFrame(openPage)}>
                    <Compass className="size-4" aria-hidden />
                    {onboarding("pageHelp")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link href="/onboarding">{start("openStart")}</Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Skeleton className="size-9 rounded-lg" />
          )}
        </div>
      </header>

      <Tabs value={section} onValueChange={navigate} className="flex min-h-0 flex-1 flex-col">
        <TabsList data-tour="project-tabs" className="shrink-0" aria-label={tw("navigation")}>
          {(
            [
              ["progress", Network, tw("progress")],
              ["chats", ListTodo, taskWorkspace("conversations")],
              ["workflow", Network, tw("workflows")],
              ["files", Files, tw("materials")],
            ] as const
          ).map(([value, Icon, label]) => (
            <TabsTrigger
              key={value}
              disabled={isLoading}
              value={value}
              data-tour={value === "files" ? "project-materials" : undefined}
              aria-label={label}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {project && section === "files" && (
          <nav aria-label={tw("materials")} className="flex shrink-0 gap-2 py-3">
            {(["files", "apps"] as const).map((view) => (
              <Button
                key={view}
                variant={tab === view ? "secondary" : "ghost"}
                size="sm"
                onClick={() => navigate(view)}
              >
                {t(view)}
              </Button>
            ))}
          </nav>
        )}
        {project && section === "settings" && (
          <nav aria-label={tNav("settings")} className="flex shrink-0 gap-2 py-3">
            {(["access", "resources", "settings"] as const).map((view) => (
              <Button
                key={view}
                variant={tab === view ? "secondary" : "ghost"}
                size="sm"
                onClick={() => navigate(view)}
              >
                {view === "access"
                  ? tw("members")
                  : view === "resources"
                    ? t("resources.title")
                    : tNav("settings")}
              </Button>
            ))}
          </nav>
        )}
        {tab === "progress" && (
          <TabsContent value="progress" className="min-h-0 flex-1 overflow-auto">
            {project ? (
              <ProjectTasks project={project} onOpenTask={openTask} />
            ) : (
              <LoadingState variant="skeleton-list" rows={3} />
            )}
          </TabsContent>
        )}
        {tab === "access" && (
          <TabsContent value="settings" className="min-h-0 flex-1 overflow-auto">
            {project && (
              <section className="space-y-4 rounded-xl border p-5">
                <h2 className="font-semibold">{tw("members")}</h2>
                <div className="flex flex-wrap gap-3">
                  <ShareResourceButton
                    resourceType="project"
                    resourceId={project.id}
                    name={project.name}
                    canManage={project.can_edit}
                  />
                  <ProjectInviteButton project={project} />
                </div>
              </section>
            )}
          </TabsContent>
        )}
        {tab === "production" && (
          <TabsContent value="progress" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {project ? (
              <ProductionWorkbench project={project} />
            ) : (
              <LoadingState variant="skeleton-list" rows={3} />
            )}
          </TabsContent>
        )}
        {canUseProjectWorkflow && tab === "workflow" && (
          <TabsContent value="workflow" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ProjectWorkflowPanel project={project} initialView="current" />
          </TabsContent>
        )}
        {tab === "taskTable" && (
          <TabsContent value="progress" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {project ? (
              <ProjectTasks project={project} onOpenTask={openTask} />
            ) : (
              <LoadingState variant="skeleton-list" rows={4} />
            )}
          </TabsContent>
        )}
        {tab === "resources" && (
          <TabsContent value="settings" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {project && <ProjectResources project={project} />}
          </TabsContent>
        )}
        {tab === "files" && (
          <TabsContent value="files" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {project ? (
              <ProjectFiles project={project} />
            ) : (
              <FileExplorer source={{ kind: "project", id }} files={null} isLoading error={null} />
            )}
          </TabsContent>
        )}
        {tab === "legacyChats" && project && (
          <TabsContent value="chats" className="min-h-0 flex-1 overflow-auto">
            <ProjectChats project={project} />
          </TabsContent>
        )}
        {tab === "chats" && (
          <TabsContent value="chats" className="flex min-h-0 flex-1 flex-col overflow-auto">
            {project ? (
              <ProjectTaskSurface project={project} />
            ) : (
              <LoadingState variant="skeleton-list" rows={3} />
            )}
          </TabsContent>
        )}
        {tab === "apps" && (
          <TabsContent value="files" className="flex min-h-0 flex-1 flex-col overflow-auto">
            {project ? (
              <ProjectApps project={project} />
            ) : (
              <LoadingState
                variant="skeleton-cards"
                className="grid-cols-1 sm:grid-cols-1 md:grid-cols-2"
              />
            )}
          </TabsContent>
        )}
        {tab === "runs" && (
          <TabsContent value="workflow" className="flex min-h-0 flex-1 flex-col overflow-auto">
            {project ? (
              <ProjectWorkflowPanel project={project} initialView="history" />
            ) : (
              <LoadingState variant="skeleton-list" rows={3} />
            )}
          </TabsContent>
        )}
        {tab === "settings" && (
          <TabsContent value="settings" className="min-h-0 flex-1 overflow-auto">
            {/* Keyed on the saved row, so a save that comes back re-seeds the form. */}
            {project ? (
              <ProjectSettings key={project.updated_at ?? project.id} project={project} />
            ) : (
              <div className="space-y-6">
                <Skeleton className="h-80 w-full rounded-2xl" />
                <Skeleton className="h-64 w-full rounded-2xl" />
              </div>
            )}
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
