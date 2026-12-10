"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@/components/ui";
import { usePermissions, useWorkflows } from "@/hooks";
import type { WorkflowProjectBinding } from "@/lib/project-flow-api";
import { ROUTES } from "@/lib/constants";
import { useAgentSelectionStore } from "@/stores";
import { Perm } from "@/types/permissions";
import { isChattable } from "@/lib/workflows/triggers";

export function milestoneChoiceId(binding: WorkflowProjectBinding) {
  return `milestone:${binding.project_id}:${binding.workflow_id}`;
}

export function ChatWorkflowPicker({
  binding,
  milestoneOnly = false,
  menuRow = false,
}: {
  binding?: WorkflowProjectBinding;
  milestoneOnly?: boolean;
  menuRow?: boolean;
}) {
  const t = useTranslations("workspaceHome");
  const { can } = usePermissions();
  const enabled = can(Perm.workflowsRun);
  const { workflows, isLoading, error, refetch } = useWorkflows({ enabled });
  const selected = useAgentSelectionStore((state) => state.selectedWorkflowId);
  const select = useAgentSelectionStore((state) => state.selectWorkflow);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const picked = useRef(false);
  if (!enabled) return null;

  const choices = [
    ...(binding ? [{ id: milestoneChoiceId(binding), name: binding.workflow_name }] : []),
    ...(milestoneOnly
      ? []
      : workflows.filter((item) => isChattable(item) && item.id !== binding?.workflow_id)),
  ];
  const current = choices.find((workflow) => workflow.id === selected);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          size="sm"
          variant={current ? "secondary" : "ghost"}
          className={
            menuRow
              ? "hover:bg-accent min-h-10 w-full justify-start gap-3 px-3 text-sm"
              : "text-muted-foreground hover:text-foreground min-w-0 gap-1.5 px-2"
          }
          aria-label={t("chatWorkflowAction")}
          title={current?.name ?? t("chatWorkflowAction")}
        >
          <Workflow className="size-4 shrink-0" aria-hidden />
          <span className={menuRow ? "truncate" : "max-w-28 truncate max-sm:hidden"}>
            {current?.name ?? t(menuRow ? "chatWorkflowAction" : "chatWorkflowShort")}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(21rem,calc(100vw-2rem))] space-y-3"
        align="start"
        side="top"
        onCloseAutoFocus={(event) => {
          if (!picked.current) return;
          picked.current = false;
          const editor = trigger.current?.form?.querySelector<HTMLElement>(
            '[role="textbox"][contenteditable="true"]',
          );
          if (editor) {
            event.preventDefault();
            editor.focus({ preventScroll: true });
          }
        }}
      >
        <div>
          <h2 className="font-semibold">{t("chatWorkflowAction")}</h2>
          <p className="text-muted-foreground mt-1 text-xs">{t("chatWorkflowHint")}</p>
        </div>
        {!choices.length && isLoading ? (
          <p role="status" className="text-muted-foreground text-sm">
            {t("chatWorkflowLoading")}
          </p>
        ) : !choices.length && error ? (
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            {t("chatWorkflowRetry")}
          </Button>
        ) : choices.length > 0 ? (
          <div className="max-h-64 space-y-1 overflow-auto">
            {choices.map((workflow) => (
              <Button
                key={workflow.id}
                type="button"
                size="sm"
                variant="ghost"
                className="w-full justify-between"
                onClick={() => {
                  picked.current = true;
                  select(workflow.id);
                  setOpen(false);
                }}
              >
                <span className="truncate">{workflow.name}</span>
                {current?.id === workflow.id && <Check aria-hidden />}
              </Button>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">{t("chatWorkflowEmpty")}</p>
        )}
        <div className="flex flex-wrap gap-2 border-t pt-2">
          {can(Perm.workflowsView) && (
            <Button asChild size="sm" variant="ghost">
              <Link href={ROUTES.WORKFLOWS}>
                {t("openWorkflows")}
                <ArrowUpRight aria-hidden />
              </Link>
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
