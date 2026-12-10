import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api-client";
import { qk } from "@/lib/query-keys";
import { useDecideWorkflowApproval } from "./use-workflow-approvals";

vi.mock("@/lib/api-client", () => ({ apiClient: { post: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

it("a decision invalidates the same run and project task views without refetching project files", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const keys = [
    qk.workflows.run("run"),
    qk.projects.workflow("projectA"),
    qk.projects.workflowRuns("projectA", "current", 0),
    qk.projects.workflowRuns("projectA", "history", 0),
    qk.projects.workflowRuns("projectB", "current", 0),
  ];
  for (const key of keys) client.setQueryData(key, []);
  const files = qk.projects.files("projectA");
  client.setQueryData(files, []);
  vi.mocked(apiClient.post).mockResolvedValue({ id: "approval", status: "approved" });
  const { result, unmount } = renderHook(() => useDecideWorkflowApproval(), { wrapper });
  await act(() => result.current.mutateAsync({ id: "approval", approved: true }));
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(files)?.isInvalidated).toBe(false);
  unmount();
  client.clear();
});
