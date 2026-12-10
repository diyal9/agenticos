import { PrototypePlaytest } from "@/components/projects/prototype-playtest";

type Search = Record<string, string | string[] | undefined>;

export default async function GamePlaytestPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const query = await searchParams;
  const value = (key: string) => (typeof query[key] === "string" ? query[key] : "");
  return (
    <PrototypePlaytest
      archive={query.archive === "1"}
      projectId={value("project")}
      organizationId={value("org")}
      version={value("version")}
      runId={value("run")}
      workflowId={value("workflow")}
    />
  );
}
