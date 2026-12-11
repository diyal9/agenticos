vi.mock("@/components/projects/project-tasks", () => ({
  ProjectTasks: () => <div>Full project task table</div>,
}));
vi.mock("@/components/projects/project-chats", () => ({
  ProjectChats: () => <div>Historical project conversations</div>,
}));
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
vi.mock("@/components/projects/project-tracking-control", () => ({
  ProjectTrackingControl: () => null,
}));
vi.mock("@/lib/project-flow-api", () => ({ projectFlowApi: { get: async () => null } }));
vi.mock("@/components/projects/project-workflow-panel", () => ({
  ProjectWorkflowPanel: ({ initialView }: { initialView: string }) => (
    <div>{initialView === "current" ? "Dedicated project workspace" : "Project history"}</div>
  ),
}));
vi.mock("@/components/projects/project-task-surface", () => ({
  ProjectTaskSurface: () => <div>Project task records</div>,
}));
import { Suspense, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/types/projects";
import { trackingProject } from "@/test-utils/project-tracking";
import { ApiError } from "@/lib/api-error";
import ProjectPage from "./page";
import { useConversationStore } from "@/stores";
import { useOnboardingStore } from "@/stores/onboarding-store";

let project: Project | null = null;
let projectError: Error | null = null;
let tab = "files";
let task: string | null = null;
const setTab = vi.fn<(value: string) => void>();
const setTask = vi.fn<(value: string | null) => void>();
vi.mock("@/hooks/use-url-state", () => ({
  useUrlState: (key: string) =>
    key === "tab" ? [tab, setTab] : key === "task" ? [task, setTask] : [null, vi.fn()],
}));
vi.mock("@/lib/locale-navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-projects", async () => {
  const actual =
    await vi.importActual<typeof import("@/hooks/use-projects")>("@/hooks/use-projects");
  return {
    ...actual,
    useProject: () => ({
      project,
      isLoading: project === null && !projectError,
      error: projectError,
    }),
    useProjectChats: () => ({
      chats: [],
      total: 0,
      isLoading: false,
      error: null,
      hasMore: false,
      loadingMore: false,
      loadMore: vi.fn(),
    }),
    useProjectFiles: () => ({
      files: null,
      isLoading: true,
      error: null,
      uploads: [],
      upload: { isPending: false },
      addFolder: {},
      remove: {},
    }),
  };
});
let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <Suspense fallback={null}>{children}</Suspense>
    </QueryClientProvider>
  );
}
type MountedPage = Pick<ReturnType<typeof render>, "container" | "rerender">;

async function mount(page: ReactNode): Promise<MountedPage> {
  let view: MountedPage | undefined;
  await act(async () => {
    view = render(page, { wrapper });
  });
  if (view === undefined) throw new Error("Project page did not mount");
  return view;
}

beforeEach(() => {
  useConversationStore.getState().reset();
  useOnboardingStore.getState().close();
  clientNavigations.clear();
  project = null;
  projectError = null;
  tab = "files";
  task = null;
  setTab.mockClear();
  setTask.mockClear();
});

it("keeps project identity in the breadcrumb without a visible title above an opened task", async () => {
  tab = "chats";
  task = "task-1";
  project = {
    ...trackingProject,
    id: "p-1",
    name: "Launch",
    description: "Full project description",
  };
  await mount(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
  expect(screen.getByRole("heading", { level: 1, name: "Launch" })).toHaveClass("sr-only");
  expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Launch");
  expect(screen.queryByText("Full project description")).not.toBeInTheDocument();
  expect(screen.queryByText("L")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Project options" })).toBeInTheDocument();
  expect(screen.getByRole("tablist")).toBeInTheDocument();
  expect(screen.getByText("Project task records")).toBeInTheDocument();
});

it("keeps project information and page guidance in the compact project menu", async () => {
  project = { ...trackingProject, id: "p-1", description: "Project context remains accessible" };
  await mount(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
  await userEvent.click(screen.getByRole("button", { name: "Project options" }));
  expect(screen.getByText("Project context remains accessible")).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "Get started" })).toHaveAttribute(
    "href",
    "/onboarding",
  );
  await userEvent.click(screen.getByRole("menuitem", { name: "Show tips for this page" }));
  await waitFor(() => expect(useOnboardingStore.getState().isOpen).toBe(true));
  expect(useOnboardingStore.getState().mode).toBe("page");
});

describe("project loading layout", () => {
  it.each(["files", "chats", "production", "tasks", "apps", "runs"])(
    "keeps the selected %s tab while the project loads",
    async (selected) => {
      tab = selected;
      await mount(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
      const active = await screen.findByRole("tab", { selected: true });
      expect(active).toBeDisabled();
      expect(active).toHaveAttribute("data-state", "active");
      expect(screen.getAllByRole("tab")).toHaveLength(4);
    },
  );

  it("preserves the header and tabs while the files fill the same two-pane grid", async () => {
    const params = Promise.resolve({ id: "p-1" });
    const { container, rerender } = await mount(<ProjectPage params={params} />);
    const tabs = await screen.findByRole("tablist");
    const header = container.querySelector("h1");
    const files = screen.getByRole("tabpanel", { name: "Materials" });
    const gridClasses = Array.from(files.querySelectorAll(".grid")).map((node) => node.className);
    project = {
      id: "p-1",
      name: "Launch",
      description: null,
      instructions: "",
      default_agent_id: null,
      default_agent_name: null,
      owner_user_id: "me",
      visibility: "private",
      backend: "state",
      runtime: null,
      chat_count: 0,
      last_active_at: null,
      shared_groups: [],
      can_use: false,
      can_edit: false,
      created_at: null,
      updated_at: null,
    };
    rerender(<ProjectPage params={params} />);
    expect(await screen.findByRole("heading", { name: "Launch" })).toBe(header);
    expect(screen.queryByText("L")).not.toBeInTheDocument();
    expect(screen.getByRole("tablist")).toBe(tabs);
    expect(screen.getByRole("tabpanel", { name: "Materials" })).toBe(files);
    expect(Array.from(files.querySelectorAll(".grid")).map((node) => node.className)).toEqual(
      gridClasses,
    );
  });
});

it("lets only members with project use open the dedicated workflow tab", async () => {
  tab = "workflow";
  project = { ...trackingProject, id: "p-1", can_use: false, can_edit: false };
  const params = Promise.resolve({ id: "p-1" });
  const view = await mount(<ProjectPage params={params} />);
  expect(await screen.findByRole("tab", { selected: true })).toHaveTextContent("Workflows");
  expect(screen.queryByRole("tab", { name: "Project workflow" })).not.toBeInTheDocument();
  expect(screen.queryByText("Dedicated project workspace")).not.toBeInTheDocument();

  project = { ...project, can_use: true };
  view.rerender(<ProjectPage params={params} />);
  expect(await screen.findByRole("tab", { selected: true })).toHaveTextContent("Workflows");
  expect(screen.getByText("Dedicated project workspace")).toBeVisible();
});

it("opens a project on Progress while keeping explicit Files links", async () => {
  tab = "";
  const view = await mount(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
  expect(await screen.findByRole("tab", { selected: true })).toHaveTextContent("Progress");
  expect(screen.getAllByRole("tab")[0]).toHaveTextContent("Progress");
  view.rerender(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
  tab = "files";
  view.rerender(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
  expect(await screen.findByRole("tab", { selected: true })).toHaveTextContent("Materials");
});

it("shows the workflow setup and project tabs before production is enabled", async () => {
  tab = "production";
  project = {
    id: "p-1",
    name: "Launch",
    description: null,
    instructions: "",
    default_agent_id: null,
    default_agent_name: null,
    owner_user_id: "me",
    visibility: "private",
    backend: "state",
    runtime: null,
    chat_count: 0,
    last_active_at: null,
    shared_groups: [],
    can_use: false,
    can_edit: true,
    created_at: null,
    updated_at: null,
  };
  await mount(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
  expect(await screen.findByRole("heading", { name: "Set up the project workflow" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Enable project flow" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Materials" })).toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "Task conversations" }));
  expect(setTab).toHaveBeenCalledWith("chats");
  expect(screen.queryByRole("link", { name: "New project chat" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Accept art" })).not.toBeInTheDocument();
});

it.each([0, 12])(
  "keeps task navigation independent from the old chat count (%s)",
  async (count) => {
    tab = "chats";
    project = { ...trackingProject, id: "p-1", name: "Launch", can_use: true, chat_count: count };
    await mount(<ProjectPage params={Promise.resolve({ id: "p-1" })} />);
    expect(await screen.findByText("Project task records")).toBeVisible();
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.getByRole("tab", { name: "Task conversations" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(
      screen.getByRole("tab", { name: "Task conversations" }),
    ).not.toHaveAccessibleDescription();
    expect(screen.queryByRole("link", { name: "New chat" })).toBeNull();
    expect(useConversationStore.getState().chatNavigationPending).toBe(false);
    expect(screen.getByRole("heading", { name: "Launch" })).toHaveClass("sr-only");
  },
);
describe("a project that is gone or private", () => {
  it("offers the way back to the project list instead of a bare error", async () => {
    projectError = new ApiError(404, "Project not found");
    await mount(<ProjectPage params={Promise.resolve({ id: "p-gone" })} />);
    expect(await screen.findByRole("link", { name: "All projects" })).toHaveAttribute(
      "href",
      expect.stringMatching(/\/projects$/),
    );
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument();
  });
});
it("keeps legacy project conversations discoverable inside the same project shell", async () => {
  project = { ...trackingProject, id: "p-1", can_use: true };
  tab = "legacyChats";
  await mount(<ProjectPage params={Promise.resolve({ id: project!.id })} />);
  expect(await screen.findByText("Historical project conversations")).toBeVisible();
  expect(screen.getByRole("tab", { name: "Task conversations" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.queryByText("Project task records")).not.toBeInTheDocument();
});
