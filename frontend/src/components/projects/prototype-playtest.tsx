"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { FileTextView } from "@/components/files/file-render";
import { Button } from "@/components/ui";
import { usePrototypePlaytest } from "@/hooks/use-prototype-playtest";
import { usePrototypeRunEvidence } from "@/hooks/use-prototype-run-evidence";
import { ROUTES } from "@/lib/constants";
import { matchesPrototypeRun } from "@/lib/prototype-playtest";
import { useOrgStore } from "@/stores/org-store";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

interface Props {
  archive?: boolean;
  projectId: string;
  organizationId: string;
  version: string;
  runId: string;
  workflowId: string;
}

export function PrototypePlaytest({
  archive = false,
  projectId,
  organizationId,
  version,
  runId,
  workflowId,
}: Props) {
  const t = useTranslations("prototypePlaytest");
  const files = useTranslations("files");
  const activeOrgId = useOrgStore((state) => state.activeOrgId);
  const valid =
    UUID.test(projectId) &&
    UUID.test(organizationId) &&
    UUID.test(runId) &&
    UUID.test(workflowId) &&
    SHA256.test(version);
  const sameOrg = activeOrgId === organizationId;
  const evidence = usePrototypeRunEvidence(runId, valid && sameOrg && !archive);
  const matches =
    evidence.data !== undefined &&
    matchesPrototypeRun(
      evidence.data,
      { projectId, organizationId, version, runId, workflowId },
      typeof window === "undefined" ? "http://localhost" : window.location.origin,
    );
  // Archived receipts can open the stored project original under its normal
  // file permissions. Only a proven native run can use the interactive frame.
  const canRead = valid && sameOrg && (archive || matches);
  const candidate = usePrototypePlaytest(projectId, version, canRead);
  const runHref = ROUTES.WORKFLOW_RUN_DETAIL(workflowId, runId);
  const frameAddress = `/api/game-playtest/frame?${new URLSearchParams({
    project: projectId,
    org: organizationId,
    version,
    run: runId,
    workflow: workflowId,
  })}`;

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <header className="border-border flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">{archive ? files("preview") : t("title")}</h1>
          {!archive && <p className="text-muted-foreground mt-1 text-sm">{t("hint")}</p>}
          {valid && (
            <p className="text-muted-foreground mt-2 font-mono text-xs break-all">
              {t("fingerprint", { version })}
            </p>
          )}
        </div>
        {canRead && candidate.data && (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href={ROUTES.PROJECT_DETAIL(projectId) + (archive ? "?tab=files" : "")}>
                {t("project")}
              </Link>
            </Button>
            {!archive && (
              <Button asChild>
                <Link href={runHref}>{t("feedback")}</Link>
              </Button>
            )}
          </div>
        )}
      </header>
      {!valid && <p role="alert">{t("invalidLink")}</p>}
      {valid && !activeOrgId && <p role="status">{t("loading")}</p>}
      {valid && activeOrgId && !sameOrg && <p role="alert">{t("wrongOrganization")}</p>}
      {!archive && valid && sameOrg && evidence.isPending && (
        <p role="status">{t("checkingRun")}</p>
      )}
      {!archive && valid && sameOrg && (evidence.isError || (evidence.data && !matches)) && (
        <p role="alert">{t("runMismatch")}</p>
      )}
      {canRead && candidate.isPending && <p role="status">{t("loading")}</p>}
      {canRead && candidate.isError && (
        <div role="alert" className="space-y-2">
          <p>{t("loadFailed")}</p>
          <Button variant="outline" onClick={() => void candidate.refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {archive && canRead && candidate.data && (
        <FileTextView kind="html" name={`prototype-${version}.html`} text={candidate.data} />
      )}
      {!archive && canRead && candidate.data && (
        <iframe
          title={t("frameTitle")}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          src={frameAddress}
          className="border-border h-[min(75vh,800px)] w-full rounded-lg border bg-black"
        />
      )}
      {!archive && canRead && candidate.data && (
        <p className="text-muted-foreground text-sm">{t("feedbackHint")}</p>
      )}
    </main>
  );
}
