// Keep Next's anchor rendering, and invoke its client-navigation boundary explicitly:
// jsdom has no App Router to complete a real same-tab navigation.
const clientNavigations = vi.hoisted(() => new Map<string, (() => void) | undefined>());
vi.mock("next/link", async (importOriginal) => {
  const original = await importOriginal<typeof import("next/link")>();
  return {
    default: (props: import("react").ComponentProps<typeof original.default>) => {
      clientNavigations.set(String(props.href), () =>
        props.onNavigate?.({ preventDefault: () => {} }),
      );
      return <original.default {...props} />;
    },
  };
});
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MainEntries, OrdinaryEntries } from "./workflow-launch-catalog";
import { useConversationStore } from "@/stores";
import type { WorkflowRead } from "@/lib/workflows/types";

function workflow(live_trigger: string): WorkflowRead {
  return {
    id: "feedback",
    slug: "feedback",
    name: "Feedback",
    description: null,
    status: "published",
    visibility: "org",
    owner_user_id: null,
    current_version_id: "v1",
    live_trigger,
    tags: [],
    trigger_active: null,
    draft_revision: 1,
    entry_node: live_trigger,
    step_count: 3,
    last_run: null,
    created_at: null,
    updated_at: null,
  };
}

beforeEach(() => {
  useConversationStore.getState().reset();
  clientNavigations.clear();
});

describe.each([
  ["main entry", MainEntries],
  ["ordinary entry", OrdinaryEntries],
])("%s navigation", (_name, Entries) => {
  it("locks sending only when a chat workflow actually navigates", () => {
    render(<Entries workflows={[workflow("trigger.chat")]} />);
    const href = screen.getByRole("link").getAttribute("href");
    expect(href).toBe("/chat?new=workflow&workflow=feedback");
    expect(useConversationStore.getState().chatNavigationPending).toBe(false);
    act(() => clientNavigations.get(href ?? "")?.());
    expect(useConversationStore.getState()).toMatchObject({
      chatNavigationPending: true,
      chatNavigationTarget: "new:workflow",
    });
  });

  it("keeps manual workflow navigation out of the chat sending lock", () => {
    render(<Entries workflows={[workflow("trigger.manual")]} />);
    const href = screen.getByRole("link").getAttribute("href");
    expect(href).toBe("/workflows/feedback/runs?start=published");
    act(() => clientNavigations.get(href ?? "")?.());
    expect(useConversationStore.getState()).toMatchObject({
      chatNavigationPending: false,
      chatNavigationRequest: 0,
      chatNavigationTarget: null,
    });
  });
});
