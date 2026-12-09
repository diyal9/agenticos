import { readProjectBytes } from "@/lib/projects-api";
import type { WorkflowGraph, WorkflowNodeRunRead, WorkflowRunRead } from "@/lib/workflows/types";

const SHA256 = /^[0-9a-f]{64}$/;

/** Bind the address to the Workbench step that actually produced this run's candidate. */
export function matchesPrototypeRun(
  evidence: { run: WorkflowRunRead; nodes: WorkflowNodeRunRead[]; graph: WorkflowGraph },
  target: {
    projectId: string;
    organizationId: string;
    version: string;
    runId: string;
    workflowId: string;
  },
  origin: string,
): boolean {
  if (evidence.run.id !== target.runId || evidence.run.workflow_id !== target.workflowId)
    return false;
  return evidence.nodes.some((step) => {
    const definition = evidence.graph.nodes.find((node) => node.id === step.node_instance_id);
    if (
      definition?.definition_id !== "workbench.prototype" ||
      definition.definition_version < 2 ||
      step.status !== "succeeded"
    )
      return false;
    const output = step.output;
    const file = output?.file;
    if (
      output?.project_id !== target.projectId ||
      output.sha256 !== target.version ||
      typeof output.url !== "string" ||
      !file ||
      typeof file !== "object" ||
      !("kind" in file) ||
      file.kind !== "file"
    )
      return false;
    try {
      const url = new URL(output.url, origin);
      const expected = {
        project: target.projectId,
        org: target.organizationId,
        version: target.version,
        run: target.runId,
        workflow: target.workflowId,
      };
      return (
        url.origin === origin &&
        url.pathname === "/game-playtest" &&
        url.hash === "" &&
        url.searchParams.size === Object.keys(expected).length &&
        Object.entries(expected).every(
          ([key, value]) =>
            url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === value,
        )
      );
    } catch {
      return false;
    }
  });
}

export async function prototypeBytesMatch(bytes: ArrayBuffer, version: string): Promise<boolean> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actual = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return actual === version;
}

/** Only the exact stored candidate may run in the isolated preview frame. */
export async function readVerifiedPrototype(projectId: string, version: string): Promise<string> {
  if (!SHA256.test(version)) throw new Error("INVALID_PROTOTYPE_VERSION");
  const bytes = await (
    await readProjectBytes(projectId, `prototype-${version}.html`)
  ).arrayBuffer();
  if (!(await prototypeBytesMatch(bytes, version))) {
    throw new Error("PROTOTYPE_FINGERPRINT_MISMATCH");
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
