"use client";

import { cn } from "@/lib/utils";

import { ProjectFilter } from "@/components/projects/project-filter";

import { CatalogLoading } from "@/components/states/catalog-loading";

import { useWorkspaceFullscreen } from "@/hooks/use-workspace-fullscreen";
import { WorkspaceFullscreenButton } from "@/components/ui/workspace-fullscreen-button";
import { useMemo, useState } from "react";
import { ListFilters } from "@/components/ui/list-filters";
import { useConsoleRouter as useRouter } from "@/hooks/use-console-router";
import Link from "next/link";
import { ArrowDownWideNarrow, MessageSquare, Library, Plus, Upload } from "lucide-react";
import { WorkflowIcon as Workflow } from "@/components/icons/product-icons";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/dashboard/page-header";
import {
  Button,
  ListCard,
  ListCardEmpty,
  Pager,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useListControls,
} from "@/components/ui";
import { WorkflowCard } from "@/components/workflows/workflow-card";
import { WorkflowImportEntryDialog } from "@/components/workflows/bundle-import-dialog";
import { WorkflowTemplateDialog } from "@/components/workflows/workflow-template-dialog";
import { SaveTeamWorkflowTemplateDialog } from "@/components/workflows/save-team-workflow-template-dialog";
import { WorkflowCreateDialog } from "@/components/workflows/workflow-create-dialog";
import type { WorkflowCreateChoice } from "@/components/workflows/workflow-create-dialog";
import { usePermissions, useWorkflowActions, useWorkflows } from "@/hooks";
import { useUrlState } from "@/hooks/use-url-state";
import { ROUTES } from "@/lib/constants";
import { Perm } from "@/types/permissions";
import type { WorkflowRead, WorkflowStatus } from "@/lib/workflows/types";
import { hasPublishedManualEntry } from "@/lib/workflows/triggers";
import { FULLSCREEN_SAFE_PADDED } from "@/lib/safe-area";

type Filter = "active" | "all" | WorkflowStatus;
type Sort = "edited" | "name" | "created";

const FILTERS: readonly Filter[] = ["active", "all", "draft", "published", "archived"];
const STATUS_VIEWS = ["active", "published", "draft", "archived", "all"] as const;
const SORTS: readonly Sort[] = ["edited", "name", "created"];
const ALL_TAGS = "__all__";

function parseFilter(value: string | null): Filter {
  return FILTERS.includes(value as Filter) ? (value as Filter) : "active";
}

function parseSort(value: string | null): Sort {
  return SORTS.includes(value as Sort) ? (value as Sort) : "edited";
}

function formal(workflow: WorkflowRead): boolean {
  return workflow.status === "published" && workflow.tags.includes("product-approval");
}

/** Published product phases keep their authored order; sort the other entries normally. */
function compare(sort: Sort): (a: WorkflowRead, b: WorkflowRead) => number {
  const at = (workflow: WorkflowRead) =>
    (sort === "created" ? workflow.created_at : (workflow.updated_at ?? workflow.created_at)) ?? "";
  return (a, b) => {
    if (formal(a) !== formal(b)) return formal(a) ? -1 : 1;
    return formal(a) || sort === "name" ? a.name.localeCompare(b.name) : at(b).localeCompare(at(a));
  };
}

/**
 * The workflows list — draft / published / archived, like the agents list.
 *
 * Lists what the caller can see, filters by status, and offers a permission-gated
 * create (blank canvas or a template) and per-row duplicate. Both creation paths
 * seed a new workflow's draft and route straight into the editor.
 */
export default function WorkflowsPage() {
  const {
    ref: galleryRef,
    expanded: galleryFullscreen,
    toggle: toggleGalleryFullscreen,
  } = useWorkspaceFullscreen();
  const t = useTranslations("pages.workflows");
  const tRunList = useTranslations("projects.runs");
  const router = useRouter();
  const { can, isLoading: permissionsLoading } = usePermissions();
  const canCreate = can(Perm.workflowsCreate);
  const [projectId, setProjectId] = useUrlState("project");
  // Gate the list query so a caller without workflows:view never hits the network
  // for a list a refusal would answer — not fetched, not a 403 in the log (#1787 F3).
  const { workflows, isLoading, error, refetch, create, duplicate } = useWorkflows({
    projectId,
    enabled: can(Perm.workflowsView),
  });

  const loading = isLoading || permissionsLoading;
  const actions = useWorkflowActions();
  const canEdit = can(Perm.workflowsEdit);

  // Kept in the URL, so a reload - or a link someone was sent - shows the same list.
  const [filterParam, setFilterParam] = useUrlState("status");
  const [sortParam, setSortParam] = useUrlState("sort");
  const [tagParam, setTagParam] = useUrlState("tag");
  const [queryParam, setQueryParam] = useUrlState("q");
  const filter = parseFilter(filterParam);
  const sort = parseSort(sortParam);
  const [createOpen, setCreateOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateSource, setTemplateSource] = useState<WorkflowRead | null>(null);
  const [initial, setInitial] = useState<WorkflowCreateChoice>();
  const [importOpen, setImportOpen] = useState(false);

  const tags = useMemo(
    () => [...new Set(workflows.flatMap((workflow) => workflow.tags))].sort(),
    [workflows],
  );
  // Status and tag narrow the list before the search does; the order is applied last.
  const narrowed = useMemo(
    () =>
      workflows
        .filter(
          (workflow) =>
            filter === "all" ||
            (filter === "active"
              ? workflow.status === "draft" || workflow.status === "published"
              : workflow.status === filter),
        )
        .filter((workflow) => tagParam === null || workflow.tags.includes(tagParam))
        .sort(compare(sort)),
    [workflows, filter, tagParam, sort],
  );

  // Search and paging both run over the *whole* registry the hook walked, so a
  // search still finds a workflow on what would have been a later page (#1787).
  const list = useListControls({
    items: narrowed,
    query: queryParam ?? "",
    onQueryChange: (next) => setQueryParam(next === "" ? null : next),
    matches: (workflow, needle) =>
      workflow.name.toLowerCase().includes(needle) ||
      (workflow.description ?? "").toLowerCase().includes(needle) ||
      workflow.tags.some((tag) => tag.includes(needle)),
  });
  const filtersActive = projectId !== null || tagParam !== null || (queryParam ?? "") !== "";
  const otherPublished = narrowed.some(formal);

  const onFilter = (value: Filter) => {
    setFilterParam(value === "active" ? null : value);
    list.setPage(0);
  };
  const clearFilters = () => {
    setProjectId(null);
    setTagParam(null);
    setQueryParam(null);
    list.setPage(0);
  };

  const onChoose = (choice: WorkflowCreateChoice) =>
    create.mutate(choice, {
      onSuccess: (workflow) => {
        setCreateOpen(false);
        router.push(ROUTES.WORKFLOW_DETAIL(workflow.id));
      },
    });

  const onDuplicate = (workflow: WorkflowRead) =>
    duplicate.mutate(
      { sourceId: workflow.id, name: t("copyOfName", { name: workflow.name }) },
      { onSuccess: (created) => router.push(ROUTES.WORKFLOW_DETAIL(created.id)) },
    );

  const searchControls = (
    <div
      data-tour="workflows-list"
      className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 sm:flex sm:flex-wrap"
    >
      <div className="col-span-full sm:contents">
        <ProjectFilter
          value={projectId}
          onChange={(id) => {
            setProjectId(id);
            list.setPage(0);
          }}
          fullLabel
        />
      </div>
      <SearchInput
        className="min-w-0 flex-1 sm:flex-none"
        value={queryParam ?? ""}
        onChange={(next) => {
          setQueryParam(next === "" ? null : next);
          list.setPage(0);
        }}
        placeholder={t("searchPlaceholder")}
      />
      <ListFilters compact active={Number(tagParam !== null) + Number(sort !== "edited")}>
        <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2 sm:contents">
          {tags.length > 0 && (
            <Select
              value={tagParam ?? ALL_TAGS}
              onValueChange={(value) => {
                setTagParam(value === ALL_TAGS ? null : value);
                list.setPage(0);
              }}
            >
              <SelectTrigger size="sm" className="w-36" aria-label={t("filterByTag")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_TAGS}>{t("allTags")}</SelectItem>
                {tags.map((tag) => (
                  <SelectItem key={tag} value={tag}>
                    {tag}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select
            value={sort}
            onValueChange={(value) => {
              setSortParam(value === "edited" ? null : value);
              list.setPage(0);
            }}
          >
            <SelectTrigger
              size="sm"
              icon={ArrowDownWideNarrow}
              className="w-40"
              aria-label={t("sortBy")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`sort.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </ListFilters>
      <div className="col-start-3 row-start-2 sm:contents">
        <WorkspaceFullscreenButton
          expanded={galleryFullscreen}
          onToggle={toggleGalleryFullscreen}
        />
      </div>
    </div>
  );

  const renderRow = (workflow: WorkflowRead) => (
    <li key={workflow.id}>
      <WorkflowCard
        workflow={workflow}
        canCreate={canCreate}
        canEdit={canEdit}
        canRunLive={can(Perm.workflowsRun) && hasPublishedManualEntry(workflow)}
        busy={duplicate.isPending && duplicate.variables?.sourceId === workflow.id}
        onDuplicate={() => onDuplicate(workflow)}
        onArchive={() => actions.archive.mutate(workflow.id)}
        onRestore={() => actions.unarchive.mutate(workflow.id)}
        onDelete={() => actions.remove.mutateAsync(workflow.id)}
        onSaveTemplate={() => setTemplateSource(workflow)}
      />
    </li>
  );
  const publishedPhases = list.visible.filter(formal);
  const otherWorkflows = list.visible.filter((workflow) => !formal(workflow));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageHeader
        title={t("designLibrary")}
        description={t("catalogPurpose")}
        descriptionMode="summary"
        secondaryActions={
          <>
            <Button variant="outline" asChild>
              <Link href={ROUTES.CHAT}>
                <MessageSquare className="h-4 w-4" />
                {t("openConversation")}
              </Link>
            </Button>
            {canCreate && (
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload className="h-4 w-4" />
                {t("importWorkflow")}
              </Button>
            )}
            {canCreate && (
              <Button
                variant="outline"
                onClick={() => setTemplatesOpen(true)}
                disabled={create.isPending}
              >
                <Library className="size-4" />
                {t("templateLibrary")}
              </Button>
            )}
          </>
        }
        actions={
          canCreate && (
            <Button
              onClick={() => {
                setInitial(undefined);
                setCreateOpen(true);
              }}
              disabled={create.isPending}
              data-tour="workflows-new"
            >
              <Plus className="h-4 w-4" />
              {t("newWorkflow")}
            </Button>
          )
        }
      />

      <ListCard
        ref={galleryRef}
        fill
        role={galleryFullscreen ? "dialog" : undefined}
        aria-modal={galleryFullscreen || undefined}
        aria-label={t("catalog")}
        className={
          galleryFullscreen
            ? cn(
                "bg-background fixed inset-0 z-40 overflow-y-auto rounded-none p-4 sm:p-6",
                FULLSCREEN_SAFE_PADDED,
              )
            : undefined
        }
        namedByPage
        layout="panel"
        title={t("catalog")}
        counted={
          loading
            ? null
            : list.matched === list.total
              ? t("shownCount", { count: list.total })
              : t("shownOfTotal", { visible: list.matched, total: list.total })
        }
        controls={searchControls}
      >
        <nav
          aria-label={t("filterByStatus")}
          className="border-border flex flex-wrap items-center gap-x-4 gap-y-1 border-b pb-1 sm:gap-x-6"
        >
          {STATUS_VIEWS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              className={cn(
                "focus-visible:ring-ring -mb-1 min-h-10 border-b-2 border-transparent px-1 text-sm font-medium outline-none focus-visible:ring-2",
                filter === value
                  ? "border-brand text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => onFilter(value)}
            >
              {t(`filter.${value}`)}
            </button>
          ))}
        </nav>
        {loading ? (
          <CatalogLoading kind="resource" />
        ) : error && workflows.length === 0 ? (
          <ListCardEmpty error={error} onRetry={() => void refetch()} />
        ) : list.matched === 0 ? (
          <ListCardEmpty
            onClearFilters={filtersActive ? clearFilters : undefined}
            icon={Workflow}
            title={
              filtersActive
                ? t("nothingMatches")
                : workflows.length === 0
                  ? t("noWorkflowsYet")
                  : t("noWorkflowsInStatus")
            }
            description={
              filtersActive
                ? tRunList("noMatchesHint")
                : workflows.length !== 0
                  ? undefined
                  : canCreate
                    ? t("createFirst")
                    : t("nobodyHasShared")
            }
          />
        ) : (
          <div className="space-y-5 pt-4">
            {publishedPhases.length > 0 && (
              <section aria-labelledby="workflow-catalog-product" className="space-y-2">
                <h2 id="workflow-catalog-product" className="px-1 text-sm font-semibold">
                  {t("productApprovalWorkflows")}
                </h2>
                <ul className="border-border divide-border divide-y overflow-hidden rounded-lg border">
                  {publishedPhases.map(renderRow)}
                </ul>
              </section>
            )}
            {otherWorkflows.length > 0 && (
              <section aria-label={t("otherCatalogWorkflows")} className="space-y-2">
                {otherPublished && (
                  <h2 className="text-muted-foreground px-1 text-sm font-medium">
                    {t("otherCatalogWorkflows")}
                  </h2>
                )}
                <ul className="border-border divide-border divide-y overflow-hidden rounded-lg border">
                  {otherWorkflows.map(renderRow)}
                </ul>
              </section>
            )}
            {list.pageCount > 1 && (
              <Pager
                page={list.page}
                pageCount={list.pageCount}
                matched={list.matched}
                total={list.total}
                onPage={list.setPage}
                counted={t("shownCount", { count: list.total })}
              />
            )}
          </div>
        )}
      </ListCard>

      <WorkflowImportEntryDialog open={importOpen} onOpenChange={setImportOpen} />
      {templateSource && (
        <SaveTeamWorkflowTemplateDialog
          key={templateSource.id}
          workflow={templateSource}
          onOpenChange={(open) => {
            if (!open) setTemplateSource(null);
          }}
        />
      )}
      <WorkflowTemplateDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        canProvisionTables={can(Perm.tablesCreate) && can(Perm.tablesView) && can(Perm.tablesEdit)}
        onCreated={(result) => {
          setTemplatesOpen(false);
          router.push(ROUTES.WORKFLOW_DETAIL(result.workflow.id));
        }}
        onChoose={(choice) => {
          setInitial(choice);
          setTemplatesOpen(false);
          setCreateOpen(true);
        }}
      />
      <WorkflowCreateDialog
        key={`${createOpen}-${initial?.name ?? "blank"}`}
        initial={initial}
        open={createOpen}
        onOpenChange={setCreateOpen}
        onChoose={onChoose}
        busy={create.isPending}
      />
    </div>
  );
}
