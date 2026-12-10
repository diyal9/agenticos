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
const SORTS: readonly Sort[] = ["edited", "name", "created"];
const ALL_TAGS = "__all__";

function parseFilter(value: string | null): Filter {
  return FILTERS.includes(value as Filter) ? (value as Filter) : "active";
}

function parseSort(value: string | null): Sort {
  return SORTS.includes(value as Sort) ? (value as Sort) : "edited";
}

/** Newest first for the two times, A to Z for the name. */
function compare(sort: Sort): (a: WorkflowRead, b: WorkflowRead) => number {
  if (sort === "name") return (a, b) => a.name.localeCompare(b.name);
  const at = (workflow: WorkflowRead) =>
    (sort === "created" ? workflow.created_at : (workflow.updated_at ?? workflow.created_at)) ?? "";
  return (a, b) => at(b).localeCompare(at(a));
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
  const filtersActive =
    projectId !== null || filter !== "active" || tagParam !== null || (queryParam ?? "") !== "";

  const onlyArchived =
    !filtersActive && workflows.length > 0 && workflows.every((w) => w.status === "archived");

  const onFilter = (value: Filter) => {
    setFilterParam(value === "active" ? null : value);
    list.setPage(0);
  };
  const clearFilters = () => {
    setProjectId(null);
    setFilterParam(null);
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

  const statusControls = (
    <div data-tour="workflows-list" className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <ProjectFilter value={projectId} onChange={setProjectId} />
      <SearchInput
        className="min-w-0 flex-1 sm:flex-none"
        value={queryParam ?? ""}
        onChange={(next) => {
          setQueryParam(next === "" ? null : next);
          list.setPage(0);
        }}
        placeholder={t("searchPlaceholder")}
      />
      <ListFilters
        compact
        active={Number(filter !== "active") + Number(tagParam !== null) + Number(sort !== "edited")}
      >
        <Select value={filter} onValueChange={(value) => onFilter(value as Filter)}>
          <SelectTrigger size="sm" className="w-36" aria-label={t("filterByStatus")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FILTERS.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`filter.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
          onValueChange={(value) => setSortParam(value === "edited" ? null : value)}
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
      </ListFilters>
    </div>
  );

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
        layout="grid"
        title={t("catalog")}
        counted={
          loading
            ? null
            : list.matched === list.total
              ? t("shownCount", { count: list.total })
              : t("shownOfTotal", { visible: list.matched, total: list.total })
        }
        controls={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {statusControls}
            <WorkspaceFullscreenButton
              expanded={galleryFullscreen}
              onToggle={toggleGalleryFullscreen}
            />
          </div>
        }
      >
        {loading ? (
          <CatalogLoading kind="resource" />
        ) : error && workflows.length === 0 ? (
          <ListCardEmpty error={error} onRetry={() => void refetch()} />
        ) : list.matched === 0 ? (
          <ListCardEmpty
            onClearFilters={filtersActive ? clearFilters : undefined}
            icon={Workflow}
            title={filtersActive || onlyArchived ? t("nothingMatches") : t("noWorkflowsYet")}
            cta={
              onlyArchived
                ? { label: t("filter.archived"), onClick: () => onFilter("archived") }
                : undefined
            }
            description={
              filtersActive || onlyArchived
                ? tRunList("noMatchesHint")
                : canCreate
                  ? t("createFirst")
                  : t("nobodyHasShared")
            }
          />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {list.visible.map((workflow) => (
                <WorkflowCard
                  key={workflow.id}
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
              ))}
            </div>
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
