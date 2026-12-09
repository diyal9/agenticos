import { expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api-client";
import { resolveWorkflowPrompt, type PromptSnapshot } from "./langfuse-api";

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

  await expect(resolveWorkflowPrompt("workflow", "step", input)).resolves.toEqual(snapshot);
  expect(apiClient.post).toHaveBeenCalledWith(
    "/workflows/workflow/steps/step/langfuse-prompt/resolve",
    input,
  );
});
