"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Input,
  Label,
  Textarea,
} from "@/components/ui";
import { useTeamWorkflowTemplateMutations } from "@/hooks/use-team-workflow-templates";
import { getErrorMessage } from "@/lib/api-error";
import type { WorkflowRead } from "@/lib/workflows/types";

/** Mount with key={workflow.id} so switching sources starts a fresh form. */
export function SaveTeamWorkflowTemplateDialog({
  workflow,
  onOpenChange,
}: {
  workflow: WorkflowRead;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("pages.workflows.teamTemplates");
  const tErrors = useTranslations("errors");
  const [name, setName] = useState(workflow.name);
  const [description, setDescription] = useState(workflow.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const { save } = useTeamWorkflowTemplateMutations();
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("saveTitle")}</DialogTitle>
          <DialogDescription>{t("sourceHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setError(null);
            try {
              await save.mutateAsync({
                workflow_id: workflow.id,
                name: name.trim(),
                description: description.trim() || null,
              });
              onOpenChange(false);
            } catch (failure) {
              setError(getErrorMessage(failure, tErrors));
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="team-template-name">{t("name")}</Label>
            <Input
              id="team-template-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={128}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="team-template-description">{t("description")}</Label>
            <Textarea
              id="team-template-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
            />
          </div>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim() || save.isPending}>
              {t(save.isPending ? "saving" : "save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
