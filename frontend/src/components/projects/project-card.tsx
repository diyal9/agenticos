"use client";

import { ProjectAvatar } from "@/components/projects/project-avatar";

import { ChatIcon as MessageSquare } from "@/components/icons/product-icons";
import { ArrowUpRight } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { AudienceChip } from "@/components/sharing/audience-chip";
import {
  ResourceCard,
  ResourceCardHeader,
  ResourceCardDescription,
  ResourceCardFooter,
} from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { useProjectFlowDetails } from "@/hooks/use-project-flow";
import {
  buildPlaytest,
  displayBuildVersion,
  milestoneHref,
  missingOutputs,
  nextMilestone,
  outputsForBuild,
  signedWorkbenchBuild,
  statusFor,
} from "@/lib/project-flow-items";
import type { Project } from "@/types/projects";

/**
 * Game projects open at the current milestone. Other workspaces keep their own entry point.
 */
export function ProjectCard({ project, actions }: { project: Project; actions?: ReactNode }) {
  const format = useFormatter();
  const t = useTranslations("projects");
  const stage = useTranslations("projects.production");
  const flow = useProjectFlowDetails(project.id, project.can_use);
  const nodes = flow.data?.template_key === "mobile-game" ? flow.data.nodes : [];
  const node = nextMilestone(nodes);
  const finished = node && statusFor(node, nodes) === "accepted";
  const build =
    node?.key === "device"
      ? signedWorkbenchBuild(nodes.find((entry) => entry.key === "production"))
      : undefined;
  const missing = node ? missingOutputs(node, outputsForBuild(node, build)) : [];
  const preview = node && build ? buildPlaytest(node, build) : null;
  const href = node
    ? milestoneHref(project.id, node.key) +
      (build?.external_task_id ? `&build=${encodeURIComponent(build.external_task_id)}` : "")
    : ROUTES.PROJECT_DETAIL(project.id);
  return (
    <ResourceCard className="group hover:border-primary/35 min-h-52 p-0 transition-colors">
      <Link
        href={href}
        className="flex h-full flex-1 flex-col rounded-[inherit] p-5 focus-visible:outline-offset-[-2px]"
      >
        <ResourceCardHeader>
          <ProjectAvatar name={project.name} size="lg" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h3 className="line-clamp-2 font-semibold break-words">{project.name}</h3>
            <AudienceChip visibility={project.visibility} groups={project.shared_groups} />
          </div>
        </ResourceCardHeader>
        {node ? (
          <dl className="my-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{stage("cardMilestone")}</dt>
            <dd className="font-medium">{stage(`stages.${node.key}`)}</dd>
            {build && (
              <>
                <dt className="text-muted-foreground">{stage("cardBuild")}</dt>
                <dd className="break-words">{displayBuildVersion(build.version)}</dd>
              </>
            )}
            {!finished && (
              <>
                <dt className="text-muted-foreground">{stage("cardAssignee")}</dt>
                <dd>
                  {node.owner_name ??
                    stage(
                      node.owner_user_id
                        ? "cardMilestoneOwner"
                        : project.owner_user_id
                          ? "projectOwner"
                          : "deviceOwnerUnassigned",
                    )}
                </dd>
              </>
            )}
            {preview && (
              <>
                <dt className="text-muted-foreground">{stage("h5.title")}</dt>
                <dd>{stage(`h5.status.${preview.status}`)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">{stage("cardOutstanding")}</dt>
            <dd>
              {finished
                ? stage("cardComplete")
                : node.pending_build
                  ? stage("buildPendingVersion", { version: node.pending_build.version })
                  : missing.length
                    ? stage("missingOutputList", {
                        items: format.list(
                          missing.map((kind) => stage(`items.${kind}`)),
                          { type: "unit" },
                        ),
                      })
                    : stage("awaitingOutputReview")}
            </dd>
          </dl>
        ) : (
          <ResourceCardDescription className="my-4 line-clamp-2">
            {flow.isError ? stage("loadFailed") : project.description}
          </ResourceCardDescription>
        )}
        <ResourceCardFooter className="text-muted-foreground gap-2 text-xs">
          {!node && (
            <span className="flex shrink-0 items-center gap-1">
              <MessageSquare className="size-3.5" aria-hidden />
              {t("chatCount", { count: project.chat_count })}
            </span>
          )}
          {!node && project.default_agent_name && (
            <span className="min-w-0 truncate">
              {t("startsWith", { agent: project.default_agent_name })}
            </span>
          )}
          <span className="text-foreground ms-auto inline-flex shrink-0 items-center gap-1 font-medium">
            {t("openWorkspace")}
            <ArrowUpRight
              className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transform-none"
              aria-hidden
            />
          </span>
        </ResourceCardFooter>
      </Link>
      {actions}
    </ResourceCard>
  );
}
