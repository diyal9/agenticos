"use client";

import { useState } from "react";
import { Lock, Plus } from "lucide-react";
import { ProjectIcon as FolderKanban } from "@/components/icons/product-icons";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/dashboard/page-header";
import { CreateProjectDialog } from "@/components/projects/create-project-dialog";
import { ProjectArchiveAction } from "@/components/projects/project-archive-action";
import { ProjectCard } from "@/components/projects/project-card";
import { CatalogLoading } from "@/components/states/catalog-loading";
import { ErrorState } from "@/components/states";
import {
  Button,
  ListCard,
  ListCardEmpty,
  PAGE_SIZE,
  Pager,
  SearchInput,
  useDebounced,
} from "@/components/ui";
import { usePermissions } from "@/hooks";
import { useProjects } from "@/hooks/use-projects";
import { useUrlState } from "@/hooks/use-url-state";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { useRouter } from "@/lib/locale-navigation";
import { Perm } from "@/types/permissions";

/**
 * Projects: instructions and files shared by every chat started in them.
 *
 * A grid of cards, the same shape as skills and context, because a project is a
 * thing somebody returns to rather than a row in a table.
 */
export default function ProjectsPage() {
  const t = useTranslations("projects");
  const archive = useTranslations("projects.archive");
  const tc = useTranslations("common");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const search = useDebounced(query);
  const [createOpen, setCreateOpen] = useState(false);
  const [status, setStatus] = useUrlState("status");
  const archived = status === "archived";
  const { can, isLoading: isLoadingPermissions } = usePermissions();
  const { projects, total, isLoading, error, refetch } = useProjects({
    archived,
    search,
    skip: page * PAGE_SIZE,
    limit: PAGE_SIZE,
    enabled: can(Perm.projectsView),
  });
  const canCreate = can(Perm.projectsEdit);
  const isSearching = search.trim() !== "";

  const header = (
    <PageHeader
      title={t("title")}
      description={t("catalogPurpose")}
      descriptionMode="summary"
      actions={
        canCreate && !archived ? (
          <Button data-tour="projects-new" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            {t("newProject")}
          </Button>
        ) : undefined
      }
    />
  );

  if (!isLoadingPermissions && !can(Perm.projectsView)) {
    return (
      <div className="flex flex-1 flex-col space-y-4">
        {header}
        <ListCard namedByPage fill empty title={t("title")}>
          <ListCardEmpty icon={Lock} title={t("cannotSee")} description={t("askForAccess")} />
        </ListCard>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col space-y-4">
      {header}
      <ListCard
        layout="grid"
        fill
        data-tour="projects-list"
        namedByPage
        title={t("title")}
        counted={error || isLoading ? null : t("projectCount", { count: total })}
        controls={
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label={archive("listFilter")} className="flex gap-1">
              <Button
                size="sm"
                variant={archived ? "ghost" : "secondary"}
                aria-pressed={!archived}
                onClick={() => {
                  setStatus(null);
                  setPage(0);
                }}
              >
                {archive("active")}
              </Button>
              <Button
                size="sm"
                variant={archived ? "secondary" : "ghost"}
                aria-pressed={archived}
                onClick={() => {
                  setStatus("archived");
                  setPage(0);
                }}
              >
                {archive("archived")}
              </Button>
            </div>
            {(isSearching || total > 0) && (
              <SearchInput
                value={query}
                onChange={(next) => {
                  setQuery(next);
                  setPage(0);
                }}
                placeholder={t("search")}
                className="sm:w-56"
              />
            )}
          </div>
        }
      >
        {isLoading || isLoadingPermissions ? (
          <CatalogLoading kind="project" />
        ) : error ? (
          <ErrorState
            description={getErrorMessage(error, tErrors)}
            cta={{ label: tc("retry"), onClick: () => void refetch() }}
          />
        ) : projects.length === 0 ? (
          <ListCardEmpty
            onClearFilters={
              isSearching
                ? () => {
                    setQuery("");
                    setPage(0);
                  }
                : undefined
            }
            icon={FolderKanban}
            title={isSearching ? t("noMatches") : archived ? archive("empty") : t("noProjectsYet")}
            description={
              isSearching ? t("searchedNames") : archived ? undefined : t("noProjectsHint")
            }
          />
        ) : (
          <>
            <div className="rise-in grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {projects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  actions={
                    project.can_edit && (
                      <ProjectArchiveAction
                        project={project}
                        onSuccess={() => {
                          if (projects.length === 1 && page > 0) setPage(page - 1);
                        }}
                      />
                    )
                  }
                />
              ))}
            </div>
            <Pager
              page={page}
              pageCount={Math.max(1, Math.ceil(total / PAGE_SIZE))}
              matched={total}
              total={total}
              onPage={setPage}
              counted={t("projectCount", { count: total })}
            />
          </>
        )}
      </ListCard>

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(project) => {
          setCreateOpen(false);
          router.push(ROUTES.PROJECT_DETAIL(project.id));
        }}
      />
    </div>
  );
}
