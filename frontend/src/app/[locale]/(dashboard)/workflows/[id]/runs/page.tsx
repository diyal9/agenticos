"use client";

import { use, useState } from "react";
import { useConsoleRouter as useRouter } from "@/hooks/use-console-router";
import { Play } from "lucide-react";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/dashboard/page-header";
import { ErrorState } from "@/components/states/error-state";
import { LoadingState } from "@/components/states/loading-state";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  NativeDisclosure,
} from "@/components/ui";
import { RunHistory } from "@/components/workflows/runs/run-history";
import { StartRunDialog } from "@/components/workflows/runs/start-run-dialog";
import { WorkflowStats } from "@/components/workflows/runs/workflow-stats";
import { usePermissions, useWorkflow, useWorkflowRuns, useWorkflowVersion } from "@/hooks";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { useWorkflowLaunchCatalog } from "@/hooks/use-workflows";
import { useUrlState } from "@/hooks/use-url-state";
import { ROUTES } from "@/lib/constants";
import { getErrorMessage } from "@/lib/api-error";
import { DIALOG_FORM, DIALOG_SCROLL } from "@/lib/dialog-sizes";
import { cn } from "@/lib/utils";
import {
  declaredFields,
  declaredInputSchema,
  sampleRunInput,
  startsByHand,
  hasPublishedManualEntry,
  entryNodes,
  entryGraph,
} from "@/lib/workflows/triggers";
import type { WorkflowGraph } from "@/lib/workflows/types";
import { Perm } from "@/types/permissions";

interface PageProps {
  params: Promise<{ id: string }>;
}

/**
 * A workflow's runs: what they did over a window, the runs themselves newest
 * first and filtered on the server, and starting one by hand.
 *
 * The list polls while any run on it is still moving, so a run started here
 * walks through its statuses without a reload. A row opens the run.
 */
export default function WorkflowRunsPage({ params }: PageProps) {
  const { id } = use(params);
  const t = useTranslations("pages.workflows");
  const common = useTranslations("common");
  const errors = useTranslations("errors");
  const router = useRouter();
  const ts = useTranslations("pages.workflows.stats");
  const { workflow } = useWorkflow(id);
  const [generalStartOpen, setGeneralStartOpen] = useState(false);
  const [projectId] = useUrlState("project");
  const [startIntent, setStartIntent] = useUrlState("start");
  const { can } = usePermissions();
  const canViewCatalog = can(Perm.workflowsView);
  const projectLinks = useWorkflowLaunchCatalog(Boolean(projectId) && canViewCatalog);
  // The collection requires a role-level View permission. A direct project
  // entry can be granted independently of that collection.
  const useDedicatedAccess = Boolean(projectId) && startIntent === "published" && !canViewCatalog;
  const dedicated = useProjectWorkflow(projectId ?? "", {
    enabled: useDedicatedAccess,
    watch: false,
  });
  const projectLink =
    canViewCatalog && !projectLinks.error
      ? projectLinks.data?.bindings.find((b) => b.project_id === projectId && b.workflow_id === id)
      : undefined;
  const projectAccess = useDedicatedAccess ? dedicated : projectLinks;
  const projectCanStart = useDedicatedAccess
    ? !dedicated.error && dedicated.data?.id === id && dedicated.data.can_start
    : projectLink?.can_start;
  const mayStart = projectId ? projectCanStart : can(Perm.workflowsRun);
  const canRunLive = Boolean(workflow && mayStart && hasPublishedManualEntry(workflow));
  const fromCatalog = startIntent === "published" && canRunLive;
  const startOpen = generalStartOpen || fromCatalog;
  const setStartOpen = (open: boolean) => {
    if (startIntent !== null) setStartIntent(null);
    setGeneralStartOpen(open);
  };
  // The live version's graph, only once the dialog is open: its trigger's fields
  // are what a real run is asked for.
  const {
    version: live,
    error: liveError,
    refetch: refetchLive,
  } = useWorkflowVersion(id, startOpen ? (workflow?.current_version_id ?? null) : null);
  const canTest =
    startIntent !== "published" && can(Perm.workflowsEdit) && workflow?.status !== "archived";
  const awaitingContract = canRunLive && (live === undefined || Boolean(liveError));
  const contractBlocksStart = awaitingContract && !canTest;
  const { start } = useWorkflowRuns(id, startOpen && !contractBlocksStart);
  const contractNotice = awaitingContract ? (
    liveError ? (
      <ErrorState
        title={t("modeReal")}
        description={getErrorMessage(liveError, errors)}
        cta={{
          label: common("retry"),
          onClick: () => {
            void refetchLive();
          },
        }}
      />
    ) : (
      <div className="space-y-2">
        <p className="text-muted-foreground text-sm">{t("modeReal")}</p>
        <LoadingState variant="pending" />
      </div>
    )
  ) : null;

  const choices = (graph: WorkflowGraph | null | undefined, byHand = false) =>
    graph === null || graph === undefined
      ? []
      : entryNodes(graph)
          .filter((node) => !byHand || startsByHand(node.definition_id))
          .map((node) => {
            const branch = entryGraph(graph, node.id);
            return {
              id: node.id,
              name: node.label ?? node.definition_id,
              fields: declaredFields(branch),
              inputSchema: declaredInputSchema(branch),
              sample: sampleRunInput(branch),
            };
          });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <PageHeader
        title={t("runsTitle")}
        description={t("runsDescription")}
        // The workflow's crumb waits for its name: "Runs › Runs" while it loads
        // read as a page nested in itself.
        breadcrumbs={[
          { label: t("title"), href: ROUTES.WORKFLOWS },
          ...(workflow ? [{ label: workflow.name, href: ROUTES.WORKFLOW_DETAIL(id) }] : []),
          { label: t("runsTitle") },
        ]}
        actions={
          canTest || canRunLive ? (
            <Button onClick={() => setStartOpen(true)}>
              <Play className="h-4 w-4" />
              {t("startRun")}
            </Button>
          ) : undefined
        }
      />
      {projectId &&
        startIntent === "published" &&
        !mayStart &&
        (projectAccess.isLoading ? (
          <LoadingState variant="pending" />
        ) : projectAccess.error ? (
          <ErrorState
            description={t("bindingError")}
            cta={{ label: common("retry"), onClick: () => void projectAccess.refetch() }}
          />
        ) : (
          <ErrorState description={errors("forbidden")} />
        ))}
      <RunHistory workflowId={id} />
      {/* The card is the fold: a disclosure inside a card drew a rule under nothing. */}
      <NativeDisclosure className="bg-card rounded-xl border px-4 py-1">
        <summary className="text-sm">{ts("heading")}</summary>
        <div className="pt-2 pb-3">
          <WorkflowStats workflowId={id} />
        </div>
      </NativeDisclosure>
      {startOpen && contractBlocksStart && (
        <Dialog open onOpenChange={setStartOpen}>
          <DialogContent className={cn(DIALOG_FORM, DIALOG_SCROLL)}>
            <DialogHeader>
              <DialogTitle>{t("startRunTitle")}</DialogTitle>
              <DialogDescription>{t("startRunDescription")}</DialogDescription>
            </DialogHeader>
            {contractNotice}
            <DialogFooter>
              <Button variant="outline" onClick={() => setStartOpen(false)}>
                {t("cancel")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {startOpen && !contractBlocksStart && (
        <StartRunDialog
          open
          onOpenChange={setStartOpen}
          canRunLive={canRunLive && !awaitingContract}
          canTest={canTest}
          liveNotice={
            projectLink ? (
              <>
                <p className="text-muted-foreground text-sm">{projectLink.project_name}</p>
                {contractNotice}
              </>
            ) : (
              contractNotice
            )
          }
          busy={start.isPending}
          error={start.error}
          onInputChange={start.reset}
          sampleInput={sampleRunInput(workflow?.draft_graph ?? null)}
          entries={choices(workflow?.draft_graph)}
          liveEntries={choices(live?.graph, true)}
          testFields={declaredFields(workflow?.draft_graph)}
          liveFields={declaredFields(live?.graph)}
          testInputSchema={declaredInputSchema(workflow?.draft_graph)}
          liveInputSchema={declaredInputSchema(live?.graph)}
          uploads
          onStart={({ mode, input, entry_node_id, files }) =>
            start.mutate(
              {
                workflow_id: id,
                mode,
                input,
                files,
                ...(projectId && mode === "real" ? { project_id: projectId } : {}),
                ...(entry_node_id ? { entry_node_id } : {}),
              },
              {
                onSuccess: (run) => {
                  setStartOpen(false);
                  router.push(ROUTES.WORKFLOW_RUN_DETAIL(id, run.id));
                },
              },
            )
          }
        />
      )}
    </div>
  );
}
