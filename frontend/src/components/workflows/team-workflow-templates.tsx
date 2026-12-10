"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Input, Label, NativeSelect } from "@/components/ui";
import { usePermissions } from "@/hooks/use-permissions";
import {
  useTeamWorkflowTemplates,
  useTeamWorkflowTemplateMutations,
} from "@/hooks/use-team-workflow-templates";
import { getErrorMessage } from "@/lib/api-error";
import type { TeamWorkflowTemplate } from "@/lib/workflows/team-templates-api";
import type { WorkflowImported } from "@/lib/workflows/types";

export function TeamWorkflowTemplates({
  onCreated,
}: {
  onCreated: (result: WorkflowImported) => void;
}) {
  const t = useTranslations("pages.workflows.teamTemplates");
  const tErrors = useTranslations("errors");
  const [includeArchived, setIncludeArchived] = useState(false);
  const query = useTeamWorkflowTemplates(includeArchived);
  return (
    <div className="space-y-4 overflow-y-auto p-1">
      <p className="text-muted-foreground text-sm">{t("sourceHint")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(event) => setIncludeArchived(event.target.checked)}
        />
        {t("showArchived")}
      </label>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {query.error && (
        <div role="alert" className="space-y-2">
          <p>{getErrorMessage(query.error, tErrors)}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {query.data?.total === 0 && <p className="text-muted-foreground text-sm">{t("empty")}</p>}
      {query.data?.items.map((template) => (
        <TeamWorkflowTemplateItem key={template.id} template={template} onCreated={onCreated} />
      ))}
    </div>
  );
}

function TeamWorkflowTemplateItem({
  template,
  onCreated,
}: {
  template: TeamWorkflowTemplate;
  onCreated: (result: WorkflowImported) => void;
}) {
  const t = useTranslations("pages.workflows.teamTemplates");
  const tErrors = useTranslations("errors");
  const { can } = usePermissions();
  const mutations = useTeamWorkflowTemplateMutations();
  const [version, setVersion] = useState(template.current_version);
  const [name, setName] = useState(template.name);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<WorkflowImported | null>(null);
  const busy =
    mutations.instantiate.isPending || mutations.update.isPending || mutations.archive.isPending;
  async function mutate(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(getErrorMessage(failure, tErrors));
    }
  }
  return (
    <section className="rounded-lg border p-4" aria-label={template.name}>
      <div className="space-y-1">
        <h3 className="font-medium">{template.name}</h3>
        {template.description && (
          <p className="text-muted-foreground text-sm">{template.description}</p>
        )}
        <p className="text-muted-foreground text-xs">
          {t(template.archived ? "archivedVersion" : "latestVersion", {
            version: template.current_version,
          })}
        </p>
      </div>
      {!template.archived && can("workflows:create") && !created && (
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void mutate(async () => {
              setCreated(
                await mutations.instantiate.mutateAsync({
                  id: template.id,
                  version,
                  name: name.trim(),
                }),
              );
            });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor={`team-template-version-${template.id}`}>{t("version")}</Label>
            <NativeSelect
              id={`team-template-version-${template.id}`}
              value={version}
              onChange={(event) => setVersion(Number(event.target.value))}
            >
              {template.versions.map((item) => (
                <option key={item.version} value={item.version}>
                  {t("versionNumber", { version: item.version })}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="min-w-40 flex-1 space-y-1">
            <Label htmlFor={`team-template-draft-${template.id}`}>{t("draftName")}</Label>
            <Input
              id={`team-template-draft-${template.id}`}
              value={name}
              maxLength={128}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={!name.trim() || busy}>
            {t(mutations.instantiate.isPending ? "creating" : "createDraft")}
          </Button>
        </form>
      )}
      {created && (
        <div className="mt-4 space-y-2" role="status">
          <p>
            {t(created.unresolved.length ? "needsConfiguration" : "draftCreated", {
              count: created.unresolved.length,
            })}
          </p>
          {created.unresolved.length > 0 && (
            <ul className="list-inside list-disc text-sm">
              {created.unresolved.map((item) => (
                <li key={`${item.node_id}:${item.field}`}>
                  <span>{item.step}</span> <code>{item.field}</code>
                </li>
              ))}
            </ul>
          )}
          <Button onClick={() => onCreated(created)}>{t("openDraft")}</Button>
        </div>
      )}
      {template.can_edit && (
        <div className="mt-4 flex flex-wrap gap-2">
          {!template.archived && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void mutate(() =>
                  mutations.update.mutateAsync({
                    id: template.id,
                    version: template.current_version,
                  }),
                )
              }
            >
              {t("updateFromPublished")}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() =>
              void mutate(() =>
                mutations.archive.mutateAsync({ id: template.id, archived: !template.archived }),
              )
            }
          >
            {t(template.archived ? "restore" : "archive")}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive mt-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
