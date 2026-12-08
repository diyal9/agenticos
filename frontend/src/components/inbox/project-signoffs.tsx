"use client";

import Link from "next/link";
import { ArrowRight, ClipboardCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import type { useProjectSignoffs } from "@/hooks/use-project-flow";
import { displayBuildVersion, isDeviceHandoff, signoffHref } from "@/lib/project-flow-items";
import styles from "./inbox-row.module.css";

export function ProjectSignoffs({ queue }: { queue: ReturnType<typeof useProjectSignoffs> }) {
  const t = useTranslations("inbox");
  const common = useTranslations("common");
  const flow = useTranslations("projects.production");

  return (
    <section aria-labelledby="inbox-project-signoffs" className="border-b last:border-b-0">
      <h2
        id="inbox-project-signoffs"
        className="text-muted-foreground px-4 pt-4 pb-1 text-xs font-medium sm:px-5"
      >
        {t("projectActions")}
      </h2>
      {!!queue.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm sm:px-5">
          {t("projectActionsFailed")}
          <Button size="sm" variant="outline" onClick={() => void queue.refetch()}>
            {common("retry")}
          </Button>
        </div>
      )}
      <ul className="pb-2">
        {queue.items.map(({ project, node, item }) => {
          const isBuildSignoff = node.pending_build?.execution_id === item.id;
          const deviceHandoff = isDeviceHandoff(node, item.id);
          return (
            <li key={item.id}>
              <Link
                href={signoffHref(project.id, node, item.id)}
                className={`${styles.row} focus-visible:bg-muted/40 outline-offset-[-2px]`}
              >
                <span className={`${styles.mark} bg-muted/50 grid place-items-center rounded-lg`}>
                  <ClipboardCheck className="text-muted-foreground size-4" aria-hidden />
                </span>
                <span>
                  <span className={styles.title}>
                    {deviceHandoff
                      ? flow("takeDeviceTesting")
                      : isBuildSignoff
                        ? t("projectBuildSignoffTitle", { project: project.name })
                        : t("projectSignoffTitle", {
                            project: project.name,
                            version: item.version,
                          })}
                  </span>
                  <span className={styles.metadata}>
                    {deviceHandoff
                      ? `${project.name} · ${displayBuildVersion(item.version)}`
                      : isBuildSignoff
                        ? displayBuildVersion(item.version)
                        : t("projectSignoffDetail", {
                            stage: flow(`stages.${node.key}`),
                            item: flow(
                              item.legacy_whole_node ? "legacyItem" : `items.${item.kind}`,
                            ),
                          })}
                  </span>
                </span>
                <ArrowRight
                  className="text-muted-foreground hidden size-4 sm:place-self-center md:block"
                  aria-hidden
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
