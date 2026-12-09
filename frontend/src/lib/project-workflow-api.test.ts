import { expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api-client";
import { getProjectWorkflow, startProjectWorkflow } from "./project-workflow-api";

vi.mock("@/lib/api-client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}));

it("reads the linked entry and its effective launch contract from the chosen project", async () => {
  const entry = {
    id: "entry",
    name: "Main workflow",
    can_start: true,
    supports_brief_form: false,
    run_ids: [],
    runs: [],
    truncated: false,
  };
  vi.mocked(apiClient.get).mockResolvedValue(entry);
  expect(await getProjectWorkflow("project+one")).toEqual(entry);
  expect(apiClient.get).toHaveBeenCalledWith("/projects/project%2Bone/workflow");
});

it("submits only the specialized form fields to the same project workflow route", async () => {
  const input = { brief: "Project goals", reference: "Released documents" };
  const run = { id: "new-run", workflow_id: "entry" };
  vi.mocked(apiClient.post).mockResolvedValue(run);
  expect(await startProjectWorkflow("project+one", input)).toEqual(run);
  expect(apiClient.post).toHaveBeenCalledWith("/projects/project%2Bone/workflow", input);
});
