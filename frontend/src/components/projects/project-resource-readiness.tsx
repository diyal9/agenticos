"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";

import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { useAuth, useMembers, useOrganizations } from "@/hooks";
import { useProjectResourceReadiness } from "@/hooks/use-project-resources";
import { ROUTES } from "@/lib/constants";
import type { ProjectResourceReadiness as Resource } from "@/lib/project-resources-api";
import type { Project } from "@/types/projects";

/** Check a real member's access; a project link alone is never a resource grant. */
export function ProjectResourceReadiness({ project }: { project: Project }) {
  const t = useTranslations("projects.readiness");
  const { user } = useAuth();
  const { activeOrg } = useOrganizations();
  const members = useMembers(project.can_edit ? (activeOrg?.id ?? "") : "");
  const [selected, setSelected] = useState<string | null>(null);
  const userId = project.can_edit ? selected : null;
  const { data, isLoading, error, refetch } = useProjectResourceReadiness(project.id, userId);
  const row = data?.items[0];
  const label = userId
    ? (members.members.find((member) => member.user_id === userId)?.full_name ??
      members.members.find((member) => member.user_id === userId)?.email ??
      t("member"))
    : t("you");

  return (
    <section className="space-y-3 rounded-xl border p-4" aria-label={t("title")}>
      <div>
        <h3 className="text-sm font-semibold">{t("title")}</h3>
        <p className="text-muted-foreground mt-1 text-sm">{t("description")}</p>
      </div>
      {project.can_edit && (
        <div className="space-y-1.5">
          <label htmlFor="readiness-member" className="text-sm font-medium">
            {t("checkFor")}
          </label>
          <Select
            value={selected ?? "self"}
            onValueChange={(value) => setSelected(value === "self" ? null : value)}
          >
            <SelectTrigger id="readiness-member" className="max-w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="self">{t("you")}</SelectItem>
              {members.members
                .filter((member) => member.user_id !== user?.id)
                .map((member) => (
                  <SelectItem key={member.user_id} value={member.user_id}>
                    {member.full_name ?? member.email}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {members.error && (
            <p role="alert" className="text-destructive text-xs">
              {t("membersFailed")}
            </p>
          )}
        </div>
      )}
      {isLoading ? (
        <p role="status" className="text-muted-foreground text-sm">
          {t("loading")}
        </p>
      ) : error || !row ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t("failed")}</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          {!row.project.can_use && (
            <p role="status" className="text-amber-700 dark:text-amber-300">
              {t("missingProjectUse", { name: label })}
            </p>
          )}
          <ResourceStatus title={t("defaultAgent")} value={row.default_agent} kind="agent" />
          <ResourceStatus
            title={t("mainWorkflow")}
            value={row.entrypoint_workflow}
            kind="workflow"
          />
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            {t("checkAgain")}
          </Button>
        </div>
      )}
    </section>
  );
}

function ResourceStatus({
  title,
  value,
  kind,
}: {
  title: string;
  value: Resource | null;
  kind: "agent" | "workflow";
}) {
  const t = useTranslations("projects.readiness");
  if (!value) return <p className="text-muted-foreground">{t("notConfigured", { name: title })}</p>;
  const href = value.resource_id
    ? kind === "agent"
      ? ROUTES.AGENT_DETAIL(value.resource_id)
      : ROUTES.WORKFLOW_DETAIL(value.resource_id)
    : null;
  const help =
    value.status === "unavailable"
      ? "checkAvailability"
      : value.status === "missing_resource_view" || value.status === "missing_resource_use"
        ? "askResourceOwner"
        : null;
  return (
    <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2">
      <span>
        {title}: {t(value.status)}
        {help && <span className="text-muted-foreground block text-xs">{t(help)}</span>}
      </span>
      {href && value.status !== "ready" && value.status !== "missing_project_use" && (
        <Link href={href} className="text-brand text-xs underline-offset-4 hover:underline">
          {t("openResource")}
        </Link>
      )}
    </div>
  );
}
