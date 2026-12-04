import type { SystemCheck } from "@/types/admin";
import type en from "../../../messages/en.json";

type Translate = (
  key: keyof typeof en.pages.admin.healthDetails,
  values?: Record<string, string>,
) => string;

/** The health API returns probe text, including arbitrary driver errors.
 * Translate only complete, known results and preserve everything else verbatim.
 */
export function healthDetail({ key, detail }: SystemCheck, t: Translate): string {
  if (detail === "not checked: the database probe failed") return t("skippedDatabase");

  switch (key) {
    case "database":
      // i18n-exempt: exact response from the database probe.
      if (detail === "SELECT 1 answered") return t("queryOk");
      break;
    case "redis":
      if (detail === "PING answered") return t("pingOk");
      // i18n-exempt: exact response from the Redis probe.
      if (detail === "PING was not answered") return t("pingMissing");
      break;
    case "vector_store": {
      const installed =
        /^pgvector (\S+) installed, (\d+) collection table\(s\) with embeddings$/.exec(detail);
      if (installed) return t("vectorInstalled", { version: installed[1]!, tables: installed[2]! });
      const available =
        /^pgvector (\S+) is available and this role may create it; the first document ingestion does$/.exec(
          detail,
        );
      if (available) return t("vectorCanCreate", { version: available[1]! });
      const restricted =
        /^pgvector (\S+) is available but this database role cannot create it, so the first document ingestion will fail after accepting the upload; create the extension as a superuser, once$/.exec(
          detail,
        );
      if (restricted) return t("vectorNoPermission", { version: restricted[1]! });
      break;
    }
    case "model_access": {
      const models =
        /^(\d+) model profile\(s\) with an active key across (\d+) organization\(s\); no provider was called$/.exec(
          detail,
        );
      if (models) return t("modelsConfigured", { profiles: models[1]!, organizations: models[2]! });
      if (
        detail ===
        "no organization has a model profile with an active key, so an agent run will fail when it resolves a model"
      )
        return t("modelsMissing");
      break;
    }
    case "scheduler": {
      const summary =
        /^(\d+) worker\(s\) alive; every minute schedule fired within (\d+) intervals$/.exec(
          detail,
        );
      if (summary) return t("schedulerOk", { workers: summary[1]!, intervals: summary[2]! });
      break;
    }
    case "map_tiles": {
      // i18n-exempt: exact response from the map tile probe.
      if (detail === "VISUAL_MAP_TILES is not set, so maps in visuals are drawn as an outline")
        return t("tilesMissing");
      const served =
        /^(.+) served the first tile; readers' browsers load the rest themselves$/.exec(detail);
      if (served) return t("tilesOk", { server: served[1]! });
      break;
    }
  }
  return detail;
}
