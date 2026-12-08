import { beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api-client";
import {
  addProjectResources,
  listProjectResources,
  projectResourceCandidates,
  projectResourceReadiness,
  removeProjectResource,
  setProjectEntrypoint,
} from "./project-resources-api";
vi.mock("@/lib/api-client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
beforeEach(() => vi.clearAllMocks());

it("walks the actual Apps endpoint beyond its first page", async () => {
  vi.mocked(apiClient.get)
    .mockResolvedValueOnce({ items: [{ id: "a", name: "One" }], total: 2 })
    .mockResolvedValueOnce({ items: [{ id: "b", name: "Two" }], total: 2 });
  expect(await projectResourceCandidates("app")).toHaveLength(2);
  expect(apiClient.get).toHaveBeenLastCalledWith("/apps", { params: { skip: "1", limit: "100" } });
});
it("keeps search and all link changes under the selected project", async () => {
  const ref = { kind: "agent", resource_id: "a" } as const;
  await listProjectResources("p", "research");
  expect(apiClient.get).toHaveBeenCalledWith("/projects/p/resources", {
    params: { q: "research" },
  });
  await addProjectResources("p", [ref]);
  expect(apiClient.post).toHaveBeenCalledWith("/projects/p/resources", { resources: [ref] });
  await removeProjectResource("p", ref);
  expect(apiClient.delete).toHaveBeenCalledWith("/projects/p/resources/agent/a");
  await setProjectEntrypoint("p", null);
  expect(apiClient.patch).toHaveBeenCalledWith("/projects/p/entrypoint", { workflow_id: null });
});

it("filters readiness by each requested member and can read the project-wide summary", async () => {
  await projectResourceReadiness("p");
  expect(apiClient.get).toHaveBeenLastCalledWith("/projects/p/resource-readiness");
  await projectResourceReadiness("p", ["member+1", "member/2"]);
  expect(apiClient.get).toHaveBeenLastCalledWith(
    "/projects/p/resource-readiness?user_id=member%2B1&user_id=member%2F2",
  );
});
it("uses the app title but keeps the agent's own name and tolerates an empty catalog", async () => {
  const candidate = { id: "item", name: "Api name", title: "Page title" };
  vi.mocked(apiClient.get)
    .mockResolvedValueOnce({ items: [candidate], total: 1 })
    .mockResolvedValueOnce({ items: [candidate], total: 1 })
    .mockResolvedValueOnce({ items: [], total: 1 });
  expect((await projectResourceCandidates("app"))[0]?.name).toBe("Page title");
  expect((await projectResourceCandidates("agent"))[0]?.name).toBe("Api name");
  expect(await projectResourceCandidates("table")).toEqual([]);
});
