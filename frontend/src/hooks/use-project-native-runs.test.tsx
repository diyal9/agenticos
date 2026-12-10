import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api-client";
import { qk } from "@/lib/query-keys";
import { useProjectNativeRuns } from "./use-project-native-runs";

vi.mock("@/lib/api-client", () => ({ apiClient: { get: vi.fn() } }));

it("reads the exact project, view and page without admitting any new execution", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  vi.mocked(apiClient.get).mockResolvedValue({ items: [], total: 0 });
  const current = renderHook(() => useProjectNativeRuns("project+A", "current", 0), { wrapper });
  const history = renderHook(() => useProjectNativeRuns("project+B", "history", 2), { wrapper });
  await waitFor(() => expect(current.result.current.data).toEqual({ items: [], total: 0 }));
  await waitFor(() => expect(history.result.current.data).toEqual({ items: [], total: 0 }));
  expect(apiClient.get).toHaveBeenCalledWith("/projects/project%2BA/workflow-runs", {
    params: { view: "current", skip: "0", limit: "20" },
  });
  expect(apiClient.get).toHaveBeenCalledWith("/projects/project%2BB/workflow-runs", {
    params: { view: "history", skip: "40", limit: "20" },
  });
  expect(client.getQueryData(qk.projects.workflowRuns("project+A", "history", 0))).toBeUndefined();
  current.unmount();
  history.unmount();
  client.clear();
});
