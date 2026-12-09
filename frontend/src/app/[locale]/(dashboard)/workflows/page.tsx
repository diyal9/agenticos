"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/dashboard/page-header";
import { Button, Skeleton } from "@/components/ui";
import { EmployeeWorkflowActivity } from "@/components/workflows/employee-workflow-activity";
import { ProjectPlaytests } from "@/components/workflows/project-playtests";
import { usePermissions } from "@/hooks";
import { ROUTES } from "@/lib/constants";
import { Perm } from "@/types/permissions";
import WorkflowManagement from "./manage/page";

export default function WorkflowsPage() {
  const t = useTranslations("pages.workflows");
  const params = useSearchParams();
  const { can, isLoading } = usePermissions();
  if (
    ["status", "sort", "tag", "q", "project"].some((k) => params.has(k)) ||
    (!isLoading && !can(Perm.workflowsView))
  )
    return <WorkflowManagement />;
  if (isLoading) return <Skeleton className="h-24 w-full" />;
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title={t("title")}
        actions={
          <Button variant="outline" asChild>
            <Link href={ROUTES.WORKFLOW_MANAGE}>{t("designLibrary")}</Link>
          </Button>
        }
      />
      <EmployeeWorkflowActivity />
      <ProjectPlaytests />
    </div>
  );
}
