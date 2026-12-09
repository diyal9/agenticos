import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api-client";
import type { PromptSnapshot } from "@/lib/workflows/langfuse-api";
import { useLangfusePrompt } from "./use-langfuse-prompt";

vi.mock("@/lib/api-client", () => ({ apiClient: { post: vi.fn() } }));

it("resolves the requested prompt version for the specified workflow step", async () => {
  const input = { name: "priority", version: 2, variables: { stage: "review" } };
  const snapshot: PromptSnapshot = {
    id: "snapshot",
    name: "priority",
    version: 2,
    text: "Review the result",
    sha256: "test-digest",
  };
  vi.mocked(apiClient.post).mockResolvedValueOnce(snapshot);

  const client = new QueryClient();
  const { result } = renderHook(() => useLangfusePrompt("workflow", "step"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await act(async () => {
    await expect(result.current.mutateAsync(input)).resolves.toEqual(snapshot);
  });
  await waitFor(() => expect(result.current.data).toEqual(snapshot));
  expect(apiClient.post).toHaveBeenCalledWith(
    "/workflows/workflow/steps/step/langfuse-prompt/resolve",
    input,
  );
});
