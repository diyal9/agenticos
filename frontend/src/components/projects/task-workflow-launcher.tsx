"use client";
import { useState } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import { useTranslations } from "next-intl";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui";
import { ErrorState, LoadingState } from "@/components/states";
import { StartRunDialog } from "@/components/workflows/runs/start-run-dialog";
import { useWorkflows, useWorkflowVersion, useWorkflowLaunchCatalog } from "@/hooks/use-workflows";
import { useProjectTaskWorkspace } from "@/hooks/use-project-tasks";
import {
  declaredFields,
  declaredInputSchema,
  hasPublishedManualEntry,
  sampleRunInput,
  startsByHand,
  TRIGGER_IDS,
} from "@/lib/workflows/triggers";
import { ApiError, getErrorMessage } from "@/lib/api-error";
import { clientUuid } from "@/lib/ids";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";
import type { WorkflowRead } from "@/lib/workflows/types";

/** The picker must agree with project admission and the published default entry. */
export function eligibleTaskWorkflows(
  workflows: WorkflowRead[],
  bindings: WorkflowProjectBinding[] | undefined,
  projectId: string | undefined,
) {
  return workflows.filter(
    (flow) =>
      hasPublishedManualEntry(flow) &&
      startsByHand(flow.live_trigger) &&
      bindings?.some(
        (binding) =>
          binding.project_id === projectId && binding.workflow_id === flow.id && binding.can_start,
      ),
  );
}
export function TaskWorkflowLauncher({
  taskId,
  revision,
  onStarted,
}: {
  taskId: string;
  revision: number;
  onStarted: (runId: string) => void;
}) {
  const t = useTranslations("projects.taskWorkspace");
  const errors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<WorkflowRead | null>(null);
  const workspace = useProjectTaskWorkspace(taskId);
  const projectId = workspace.data?.project_id;
  const flows = useWorkflows({ enabled: open, projectId: projectId ?? null });
  const catalog = useWorkflowLaunchCatalog(open);
  const resourceLabels = useTranslations("projects.workflow");
  const available = eligibleTaskWorkflows(flows.workflows, catalog.data?.bindings, projectId);
  if (!workspace.data?.can_run) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="touch:min-h-11 h-9"
        onClick={() => setOpen(true)}
      >
        {t("startWorkflow")}
      </Button>
      <Dialog open={open && !selected} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("chooseWorkflow")}</DialogTitle>
          </DialogHeader>
          {flows.isLoading || catalog.isLoading ? (
            <LoadingState variant="skeleton-list" rows={3} />
          ) : flows.error || catalog.error ? (
            <ErrorState
              description={getErrorMessage(flows.error ?? catalog.error, errors)}
              cta={{
                label: t("retry"),
                onClick: () => {
                  void flows.refetch();
                  void catalog.refetch();
                },
              }}
            />
          ) : (
            <ul className="max-h-80 space-y-1 overflow-auto">
              {available.map((flow) => (
                <li key={flow.id}>
                  <Button
                    variant="ghost"
                    className="w-full justify-start"
                    onClick={() => setSelected(flow)}
                  >
                    {flow.name}
                  </Button>
                </li>
              ))}
              {!available.length && (
                <li className="text-muted-foreground space-y-2 py-4 text-sm">
                  <p>{t("noWorkflows")}</p>
                  {projectId && (
                    <Button asChild variant="outline">
                      <Link href={ROUTES.PROJECT_DETAIL(projectId) + "?tab=resources"}>
                        {resourceLabels("openResources")}
                      </Link>
                    </Button>
                  )}
                </li>
              )}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      {selected && (
        <PublishedTaskStart
          key={selected.id}
          workflow={selected}
          taskId={taskId}
          revision={revision}
          onClose={() => {
            setSelected(null);
            setOpen(false);
          }}
          onStarted={onStarted}
        />
      )}
    </>
  );
}
/** A stage refusal names only this authorized project and a known phase, never a URL. */
export function taskMilestoneTarget(error: unknown, projectId: string | undefined): string | null {
  if (
    !(error instanceof ApiError) ||
    error.status !== 409 ||
    !projectId ||
    error.details?.project_id !== projectId
  )
    return null;
  const node = error.details.node_key;
  if (
    typeof node !== "string" ||
    !["idea", "brief", "style", "prototype", "review", "production", "device"].includes(node)
  )
    return null;
  return ROUTES.PROJECT_DETAIL(projectId) + "?tab=workflow&node=" + encodeURIComponent(node);
}
function PublishedTaskStart({
  workflow,
  taskId,
  revision,
  onClose,
  onStarted,
}: {
  workflow: WorkflowRead;
  taskId: string;
  revision: number;
  onClose: () => void;
  onStarted: (id: string) => void;
}) {
  const t = useTranslations("projects.taskWorkspace");
  const errors = useTranslations("errors");
  const version = useWorkflowVersion(workflow.id, workflow.current_version_id);
  const workspace = useProjectTaskWorkspace(taskId);
  const [requestId, setRequestId] = useState(clientUuid);
  const milestone = taskMilestoneTarget(workspace.startWorkflow.error, workspace.data?.project_id);
  const graph = version.version?.graph;
  const entry = graph?.nodes.find((node) => node.id === graph.entry_node_id);
  const manual =
    entry && startsByHand(TRIGGER_IDS.has(entry.definition_id) ? entry.definition_id : null);
  if (version.isLoading || !graph || !manual)
    return (
      <Dialog open onOpenChange={onClose}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{workflow.name}</DialogTitle>
          </DialogHeader>
          {version.isLoading ? (
            <LoadingState variant="pending" />
          ) : (
            <ErrorState
              description={
                version.error ? getErrorMessage(version.error, errors) : t("unsupportedEntry")
              }
              cta={
                version.error
                  ? { label: t("retry"), onClick: () => void version.refetch() }
                  : undefined
              }
            />
          )}
        </DialogContent>
      </Dialog>
    );
  return (
    <StartRunDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      canRunLive={workspace.data?.can_run === true}
      canTest={false}
      busy={workspace.startWorkflow.isPending}
      error={workspace.startWorkflow.error}
      onInputChange={() => {
        workspace.startWorkflow.reset();
        setRequestId(clientUuid());
      }}
      liveNotice={
        milestone ? (
          <div className="space-y-2">
            <p>{t("milestoneOnly")}</p>
            <Button asChild variant="outline">
              <Link href={milestone}>{t("openMilestone")}</Link>
            </Button>
          </div>
        ) : undefined
      }
      liveFields={declaredFields(graph)}
      liveInputSchema={declaredInputSchema(graph)}
      sampleInput={sampleRunInput(graph)}
      onStart={({ input }) =>
        workspace.startWorkflow.mutate(
          {
            workflow_id: workflow.id,
            input,
            expected_revision: revision,
            client_request_id: requestId,
          },
          {
            onSuccess: (run) => {
              onStarted(run.id);
              onClose();
            },
          },
        )
      }
    />
  );
}
