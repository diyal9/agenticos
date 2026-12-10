"use client";

import { ProjectAvatar } from "@/components/projects/project-avatar";

import { use, useId } from "react";
import Link from "next/link";
import { useConversationStore } from "@/stores";
import { Plus, Network, MoreHorizontal } from "lucide-react";
import { DocumentIcon as Files, ChatIcon as MessageSquare } from "@/components/icons/product-icons";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/dashboard/page-header";
import { ProjectTrackingControl } from "@/components/projects/project-tracking-control";
import { ProjectResources } from "@/components/projects/project-resources";
import { ProjectInviteButton } from "@/components/projects/project-invite-button";
import { ProjectApps } from "@/components/projects/project-apps";
import { ProjectChats } from "@/components/projects/project-chats";
import { ProductionWorkbench } from "@/components/projects/production-workbench";
import { ProjectWorkflowPanel } from "@/components/projects/project-workflow-panel";
import { ProjectProgressOverview } from "@/components/projects/project-progress-overview";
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
} from "@/components/ui";
import { useUrlState } from "@/hooks";
import { useProject, useProjectChatCount } from "@/hooks/use-projects";

import { useUnsavedChangesStore } from "@/stores/unsaved-changes-store";
import { ApiError, getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";

/**
 * One project: its chats, its tasks, the files every agent in it shares, and the
 * instructions they all read. The tab is in the address, so "look at the files
 * in Launch" is a link.
 */
export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const chatCountId = useId();
  const t = useTranslations("projects");
  const tErrors = useTranslations("errors");
  const tNav = useTranslations("nav");
  const tw = useTranslations("projects.workspaceV2");
  const { project, isLoading, error } = useProject(id);
  const chatCount = useProjectChatCount(id) ?? project?.chat_count;
  const [tabParam, setTabParam] = useUrlState("tab");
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
    return <ErrorState description={getErrorMessage(error, tErrors)} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden pb-4 sm:gap-4">
      <PageHeader
        className="mb-0 shrink-0 md:mb-0"
        breadcrumbs={[
          { label: t("title"), href: ROUTES.PROJECTS },
          // Not the list's name again while the project loads: "Projects >
          // Projects" read as a page about the list.
          { label: project?.name ?? "" },
        ]}
        title={
          <span className="flex items-center gap-3">
            {project ? (
              <ProjectAvatar name={project.name} size="lg" />
            ) : (
              <Skeleton className="size-10 rounded-xl" />
            )}
            {project?.name ?? (
              <span
                aria-hidden
                className="bg-muted inline-block h-7 w-48 animate-pulse rounded-md"
              />
            )}
          </span>
        }
        description={project?.description ?? undefined}
        badges={
          project ? (
            <AudienceChip visibility={project.visibility} groups={project.shared_groups} />
          ) : (
            <Skeleton className="h-5 w-20" />
          )
        }
        actions={
          project ? (
            <>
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
                  <DropdownMenuItem onSelect={() => navigate("access")}>
                    {tw("members")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => navigate("resources")}
                    data-tour="project-tab-resources"
                  >
                    {t("resources.title")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => navigate("settings")}>
                    {tNav("settings")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {tab === "chats" &&
                project.can_use &&
                !["queued", "running"].includes(project.workspace_move?.status ?? "") && (
                  <Button asChild>
                    <Link
                      href={ROUTES.PROJECT_CHAT(project.id)}
                      onNavigate={() =>
                        useConversationStore
                          .getState()
                          .beginChatNavigation(ROUTES.PROJECT_CHAT(project.id))
                      }
                      title={t("newChatIn", { name: project.name })}
                      data-tour="project-new-chat"
                    >
                      <Plus className="h-4 w-4" />
                      {t("newChat")}
                    </Link>
                  </Button>
                )}
            </>
          ) : (
            <Skeleton className="h-9 w-28" />
          )
        }
      />

      <Tabs value={section} onValueChange={navigate} className="flex min-h-0 flex-1 flex-col">
        <TabsList data-tour="project-tabs" className="shrink-0" aria-label={tw("navigation")}>
          {(
            [
              ["progress", Network, tw("progress")],
              ["chats", MessageSquare, tw("conversations")],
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
              aria-describedby={value === "chats" && project ? chatCountId : undefined}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              {label}
              {value === "chats" && project && (
                <>
                  <span aria-hidden className="text-muted-foreground text-xs">
                    {chatCount ?? 0}
                  </span>
                  <span id={chatCountId} className="sr-only">
                    {t("chatCount", { count: chatCount ?? 0 })}
                  </span>
                </>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        {project && section === "progress" && (
          <nav aria-label={tw("progressNavigation")} className="flex shrink-0 gap-2 py-3">
            {(["progress", "production", "tasks"] as const).map((view) => (
              <Button
                key={view}
                variant={tab === view ? "secondary" : "ghost"}
                size="sm"
                onClick={() => navigate(view)}
              >
                {tw(view === "production" ? "milestones" : view === "tasks" ? "tasks" : "overview")}
              </Button>
            ))}
          </nav>
        )}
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
              <ProjectProgressOverview project={project} />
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
        {tab === "tasks" && (
          <TabsContent value="progress" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {project ? (
              <>
                <div className="flex justify-end pb-3">
                  {project.can_use &&
                    !["queued", "running"].includes(project.workspace_move?.status ?? "") && (
                      <ProjectTrackingControl project={project} />
                    )}
                </div>
                <ProjectTasks project={project} />
              </>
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
        {tab === "chats" && (
          <TabsContent value="chats" className="flex min-h-0 flex-1 flex-col overflow-auto">
            {project ? (
              <ProjectChats project={project} />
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
