import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { usePrototypePlaytest } from "@/hooks/use-prototype-playtest";
import { usePrototypeRunEvidence } from "@/hooks/use-prototype-run-evidence";
import { useOrgStore } from "@/stores/org-store";
import { PrototypePlaytest } from "./prototype-playtest";

vi.mock("@/hooks/use-prototype-playtest", () => ({ usePrototypePlaytest: vi.fn() }));
vi.mock("@/hooks/use-prototype-run-evidence", () => ({ usePrototypeRunEvidence: vi.fn() }));

const projectId = "00000000-0000-4000-8000-000000000001";
const organizationId = "00000000-0000-4000-8000-000000000002";
const workflowId = "00000000-0000-4000-8000-000000000003";
const runId = "00000000-0000-4000-8000-000000000004";
const version = "a".repeat(64);
const candidateUrl = `/game-playtest?project=${projectId}&org=${organizationId}&version=${version}&run=${runId}&workflow=${workflowId}`;

function evidence(run = runId) {
  return {
    data: {
      run: { id: run, workflow_id: workflowId },
      graph: {
        nodes: [{ id: "node-1", definition_id: "workbench.prototype", definition_version: 2 }],
      },
      nodes: [
        {
          node_instance_id: "node-1",
          status: "succeeded",
          output: {
            project_id: projectId,
            sha256: version,
            url: candidateUrl,
            file: { kind: "file", file_id: "00000000-0000-4000-8000-000000000050" },
          },
        },
      ],
    },
    isPending: false,
    isError: false,
  } as unknown as ReturnType<typeof usePrototypeRunEvidence>;
}

beforeEach(() => {
  vi.clearAllMocks();
  useOrgStore.setState({ activeOrgId: organizationId });
  vi.mocked(usePrototypeRunEvidence).mockReturnValue(evidence());
  vi.mocked(usePrototypePlaytest).mockReturnValue({
    data: "<!doctype html><title>Prototype</title>",
    isPending: false,
    isError: false,
  } as ReturnType<typeof usePrototypePlaytest>);
});

it("isolates the verified HTML and links feedback to the same run's approval", () => {
  render(<PrototypePlaytest {...{ projectId, organizationId, version, runId, workflowId }} />);
  const frame = screen.getByTitle("Isolated game prototype");
  expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  expect(frame).not.toHaveAttribute("srcdoc");
  expect(frame).toHaveAttribute(
    "src",
    `/api/game-playtest/frame?project=${projectId}&org=${organizationId}&version=${version}&run=${runId}&workflow=${workflowId}`,
  );
  expect(screen.getByRole("link", { name: "Record playtest feedback" })).toHaveAttribute(
    "href",
    `/workflows/${workflowId}/runs/${runId}`,
  );
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, version, true);
});

it("refuses a candidate URL pasted against another run in the same project", () => {
  vi.mocked(usePrototypeRunEvidence).mockReturnValue(
    evidence("00000000-0000-4000-8000-000000000099"),
  );
  render(<PrototypePlaytest {...{ projectId, organizationId, version, runId, workflowId }} />);
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, version, false);
  expect(screen.queryByTitle("Isolated game prototype")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Record playtest feedback" })).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toBeVisible();
});

it("opens an archived project original in a read-only frame", () => {
  const { container } = render(
    <PrototypePlaytest archive {...{ projectId, organizationId, version, runId, workflowId }} />,
  );
  expect(usePrototypeRunEvidence).toHaveBeenCalledWith(runId, false);
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, version, true);
  const frame = container.querySelector("iframe");
  expect(frame).toHaveAttribute("sandbox", "");
  expect(frame).toHaveAttribute("srcdoc", "<!doctype html><title>Prototype</title>");
  expect(frame).not.toHaveAttribute("src");
  expect(screen.queryByRole("link", { name: "Record playtest feedback" })).not.toBeInTheDocument();
});

it("withholds feedback and retries only the candidate read after its bytes fail verification", async () => {
  const refetch = vi.fn();
  vi.mocked(usePrototypePlaytest).mockReturnValue({
    data: undefined,
    isPending: false,
    isError: true,
    refetch,
  } as unknown as ReturnType<typeof usePrototypePlaytest>);
  render(<PrototypePlaytest {...{ projectId, organizationId, version, runId, workflowId }} />);
  expect(screen.queryByRole("link", { name: "Record playtest feedback" })).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.queryByTitle("Isolated game prototype")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalledOnce();
});

it("does not fetch or run a candidate from another active organization", () => {
  useOrgStore.setState({ activeOrgId: "00000000-0000-4000-8000-000000000005" });
  render(<PrototypePlaytest {...{ projectId, organizationId, version, runId, workflowId }} />);
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, version, false);
  expect(screen.queryByTitle("Isolated game prototype")).not.toBeInTheDocument();
});

it("waits for the active organization before requesting run evidence or candidate bytes", () => {
  useOrgStore.setState({ activeOrgId: null });
  vi.mocked(usePrototypeRunEvidence).mockReturnValue({
    ...evidence(),
    data: undefined,
    isPending: true,
  } as ReturnType<typeof usePrototypeRunEvidence>);
  render(<PrototypePlaytest {...{ projectId, organizationId, version, runId, workflowId }} />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading the verified candidate");
  expect(usePrototypeRunEvidence).toHaveBeenCalledWith(runId, false);
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, version, false);
});

it("checks the run before loading the candidate and shows the corresponding pending states", () => {
  vi.mocked(usePrototypeRunEvidence).mockReturnValue({
    ...evidence(),
    data: undefined,
    isPending: true,
  } as ReturnType<typeof usePrototypeRunEvidence>);
  const props = { projectId, organizationId, version, runId, workflowId };
  const view = render(<PrototypePlaytest {...props} />);
  expect(screen.getByRole("status")).toHaveTextContent("Checking the candidate");
  expect(usePrototypeRunEvidence).toHaveBeenCalledWith(runId, true);
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, version, false);

  vi.mocked(usePrototypeRunEvidence).mockReturnValue(evidence());
  vi.mocked(usePrototypePlaytest).mockReturnValue({
    data: undefined,
    isPending: true,
    isError: false,
  } as ReturnType<typeof usePrototypePlaytest>);
  view.rerender(<PrototypePlaytest {...props} />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading the verified candidate");
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, version, true);
  expect(screen.queryByTitle("Isolated game prototype")).not.toBeInTheDocument();
});

it("rejects malformed candidate links before looking up their evidence", () => {
  render(
    <PrototypePlaytest {...{ projectId, organizationId, runId, workflowId }} version="wrong" />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("This playtest link is missing");
  expect(usePrototypeRunEvidence).toHaveBeenCalledWith(runId, false);
  expect(usePrototypePlaytest).toHaveBeenCalledWith(projectId, "wrong", false);
});
