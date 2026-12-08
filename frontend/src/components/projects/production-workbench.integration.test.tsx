import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { assert, beforeEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores";
import { trackingProject } from "@/test-utils/project-tracking";
import type {
  DeliverableVersion,
  ExecutionView,
  FlowNode,
  ProjectFlow,
} from "@/lib/project-flow-api";
import {
  complete,
  buildPlaytest,
  displayBuildVersion,
  inputFields,
  nextMilestone,
  pendingSignoffs,
  signoffHref,
  statusFor,
} from "@/lib/project-flow-items";
import { LiveProductionWorkbench } from "./live-production-workbench";
import { ProductionWorkbench } from "./production-workbench";
import { useProjectFlow } from "@/hooks/use-project-flow";
import { DevicePlaytest } from "./device-playtest";
import { CandidateReference, DeliveryReview, RegisterDelivery } from "./flow-delivery";
import { MilestoneExecution } from "./milestone-execution";

const controls = vi.hoisted(() => ({
  signoff: vi.fn(),
  refetch: vi.fn(),
  open: vi.fn(),
  decide: vi.fn(),
  add: vi.fn(),
  start: vi.fn(),
  initialize: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(
      useCurrentLocation ? location.search : `node=${activeNode.key}${buildQuery}`,
    ),
}));
vi.mock("./flow-node-chat", () => ({
  FlowNodeChat: ({
    draft,
    target,
  }: {
    draft: { read: () => string; write: (v: string) => void };
    target: { id: string } | null;
  }) => (
    <>
      <textarea
        aria-label="Message draft"
        defaultValue={draft.read()}
        onChange={(e) => draft.write(e.target.value)}
      />
      {target?.id}
    </>
  ),
}));
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRun: () => ({ run: null, nodes: [], files: [], graph: null, error: null }),
}));
vi.mock("@/components/workflows/runs/run-handoff", () => ({ RunHandoff: () => null }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: () => false }) }));
vi.mock("@/hooks/use-workflow-approvals", () => ({
  useDecideWorkflowApproval: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/use-project-flow", () => ({
  useProjectFlow: () => ({
    isLoading: loadState === "loading",
    isError: loadState === "error",
    refetch: controls.refetch,
    data: configured ? { nodes: [...upstreamNodes, activeNode] } : null,
    signoffBuild: { mutate: controls.signoff },
    initialize: { mutate: controls.initialize },
    openDiscussion: { mutate: controls.open },
    decide: { mutate: controls.decide },
    addDeliverable: { mutate: controls.add },
  }),
  useProjectExecutions: () => ({
    query: { data: { enabled: executionsEnabled, runs }, isError: executionError },
    start: { mutate: controls.start },
  }),
  useMilestoneWorkflow: () => ({
    query: { data: nativeIds.length ? { name: "Bound workflow", run_ids: nativeIds } : null },
    start: { mutate: vi.fn() },
  }),
}));

const art: DeliverableVersion = {
  id: "v1",
  kind: "art_review",
  version: "v1",
  summary: "Palette change",
  legacy_whole_node: false,
  source_message_id: null,
  reference_url: null,
  external_task_id: null,
  input_versions: {},
  created_at: "2026-12-05T00:00:00Z",
  decisions: [],
};
const review: FlowNode = {
  id: "n",
  key: "review",
  revision: 3,
  required_inputs: [],
  conversation_id: null,
  required_outputs: ["gameplay_review", "art_review"],
  deliverables: [art],
};
let activeNode = review;
let upstreamNodes: FlowNode[] = [];
let buildQuery = "";
let configured = true;
let useCurrentLocation = false;
let nativeIds: string[] = [];
let loadState = "ready";
let executionsEnabled = true;
let executionError = false;
let runs: ExecutionView[] = [];
it("keeps H5 retests pinned to their preview and out of physical sign-off", () => {
  const build = { ...art, id: "signed-web", kind: "build", external_task_id: "run" };
  const preview = {
    ...art,
    id: "preview",
    kind: "h5_preview",
    reference_url: "https://example.com/play/",
    input_versions: { "production/build": build.id },
    external_task_id: "run",
  };
  const previous = { ...preview, id: "previous" };
  const result = { ...preview, id: "result", kind: "h5_passed", external_task_id: previous.id };
  const device = {
    ...review,
    key: "device",
    required_outputs: ["install_package", "device_report"],
    deliverables: [previous, preview, result],
  };
  expect(buildPlaytest(device, build)?.status).toBe("pending");
  expect(buildPlaytest(device, build, previous.id)?.status).toBe("passed");
  device.deliverables.push({ ...result, kind: "h5_issue", external_task_id: preview.id });
  expect(buildPlaytest(device, build)?.status).toBe("issue");
  expect(buildPlaytest(device, { ...build, id: "other" })).toBeNull();
  expect(complete(device)).toBe(false);
});
it("shortens only generated build labels without changing custom release names", () => {
  expect(displayBuildVersion("Web-8f4803b49369-2d62394e")).toBe("Web-2d62394e");
  expect(displayBuildVersion("Release-candidate-12")).toBe("Release-candidate-12");
});

it("keeps physical handoff separate from replay and opens the exact submitted evidence", async () => {
  const build: DeliverableVersion = {
    ...art,
    id: "signed-build",
    kind: "build",
    source: "workbench",
    external_task_id: "run-a",
    decisions: [
      {
        id: "accepted",
        dimension: "overall",
        verdict: "accepted",
        note: "",
        reviewer_user_id: "dev",
        created_at: art.created_at,
      },
    ],
  };
  const preview: DeliverableVersion = {
    ...art,
    id: "h5",
    kind: "h5_preview",
    reference_url: "https://example.com/play/",
    input_versions: { "production/build": build.id },
    external_task_id: "run-a",
  };
  upstreamNodes = [
    {
      ...review,
      id: "prod",
      key: "production",
      required_outputs: ["build"],
      deliverables: [build],
    },
  ];
  activeNode = {
    ...review,
    id: "device",
    key: "device",
    owner_user_id: "tester",
    required_inputs: ["production"],
    required_outputs: ["device_report"],
    deliverables: [preview],
  };
  useAuthStore.setState({
    user: { id: "tester", email: "test@example.com", is_active: true, created_at: art.created_at },
  });
  buildQuery = "&build=run-a";
  const view = render(<ProductionWorkbench project={trackingProject} />);
  expect(screen.getAllByText("Physical device testing pending")).toHaveLength(2);
  expect(screen.queryByRole("button", { name: "Review test outputs" })).toBeNull();
  activeNode = {
    ...activeNode,
    deliverables: [
      preview,
      { ...preview, id: "passed", kind: "h5_passed", external_task_id: "h5" },
    ],
  };
  view.rerender(<ProductionWorkbench project={trackingProject} />);
  expect(screen.getByRole("button", { name: "Register device test output" })).toBeVisible();
  activeNode = {
    ...activeNode,
    deliverables: [...activeNode.deliverables, { ...preview, id: "report", kind: "device_report" }],
  };
  view.rerender(<ProductionWorkbench project={trackingProject} />);
  const action = screen.getByRole("button", { name: "Review test outputs" });
  expect(screen.queryByRole("button", { name: "Register device test output" })).toBeNull();
  await userEvent.click(action);
  const dest = new URL(window.location.href);
  expect(dest.searchParams.get("version")).toBe("report");
  expect(dest.searchParams.get("build")).toBe("run-a");
  expect(dest.searchParams.get("item")).toBe("device_report");
});
it("uses the project file download for its Android build and preserves external package links", () => {
  const path = `device-builds/agenticos-${"a".repeat(32)}/${"b".repeat(64)}.apk`;
  const version = {
    ...art,
    kind: "install_package",
    reference_url: `http://localhost/api/projects/launch/files/raw?path=${path}`,
  };
  const view = render(<CandidateReference projectId="launch" version={version} />);
  expect(screen.getByRole("button", { name: "Download Android test package" })).toBeVisible();
  const external = "https://builds.example.com/android/test.apk";
  view.rerender(
    <CandidateReference projectId="launch" version={{ ...version, reference_url: external }} />,
  );
  expect(screen.getByRole("link")).toHaveAttribute("href", external);
});
it("hands a signed build only to the device owner until both outputs are submitted", () => {
  const build: DeliverableVersion = {
    ...art,
    id: "build-a",
    kind: "build",
    source: "workbench",
    external_task_id: "run-a",
    decisions: [
      {
        id: "accepted",
        dimension: "overall",
        verdict: "accepted",
        note: "",
        reviewer_user_id: "dev",
        created_at: art.created_at,
      },
    ],
  };
  const production: FlowNode = {
    ...review,
    key: "production",
    owner_user_id: "dev",
    required_outputs: ["build"],
    deliverables: [build],
  };
  const device: FlowNode = {
    ...review,
    key: "device",
    owner_user_id: "tester",
    required_inputs: ["production"],
    required_outputs: ["install_package", "device_report"],
    deliverables: [],
  };
  const nodes = [production, device];
  expect(pendingSignoffs(nodes, "dev", "owner")).toEqual([]);
  expect(pendingSignoffs(nodes, "unassigned", "owner")).toEqual([]);
  const handoff = pendingSignoffs(nodes, "tester", "owner");
  expect(handoff).toHaveLength(1);
  const [handoffRow] = handoff;
  assert.isDefined(handoffRow);
  expect(signoffHref("project-a", device, handoffRow.item.id)).toBe(
    "/projects/project-a?tab=production&node=device&build=run-a",
  );
  production.deliverables = [{ ...build, decisions: [] }];
  expect(pendingSignoffs(nodes, "tester", "owner")).toEqual([]);
  production.deliverables = [build];
  device.deliverables = [
    {
      ...art,
      id: "package",
      kind: "install_package",
      input_versions: { "production/build": build.id },
    },
  ];
  expect(pendingSignoffs(nodes, "tester", "owner")[0]?.item.id).toBe("run-a");
  device.deliverables.push({
    ...art,
    id: "report",
    kind: "device_report",
    input_versions: { "production/build": build.id },
  });
  expect(pendingSignoffs(nodes, "tester", "owner").some(({ item }) => item.id === "run-a")).toBe(
    false,
  );
});
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null });
  activeNode = review;
  upstreamNodes = [];
  buildQuery = "";
  configured = true;
  useCurrentLocation = false;
  nativeIds = [];
  loadState = "ready";
  executionsEnabled = true;
  executionError = false;
  runs = [];
});

it("shows a setup action only to editors when the project has no production flow", async () => {
  configured = false;
  const project = { ...trackingProject, can_use: true };
  const { rerender } = render(<ProductionWorkbench project={{ ...project, can_edit: false }} />);
  expect(screen.getByRole("heading", { name: "Set up the project workflow" })).toBeVisible();
  expect(screen.getByText("Prototype review")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
  rerender(<ProductionWorkbench project={{ ...project, can_edit: true }} />);
  await userEvent.click(screen.getByRole("button", { name: "Enable project flow" }));
  expect(controls.initialize).toHaveBeenCalledOnce();
});

it("opens on discussion and asks for confirmation before starting an execution", async () => {
  activeNode = { ...review, key: "prototype" };
  const user = userEvent.setup();
  render(<ProductionWorkbench project={{ ...trackingProject, can_use: true, can_edit: true }} />);
  expect(screen.getByRole("tab", { name: "Node discussion" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await user.click(screen.getByRole("tab", { name: "Workflow execution" }));
  expect(screen.getByRole("tab", { name: "Workflow execution" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(controls.open).not.toHaveBeenCalled();
  expect(controls.start).not.toHaveBeenCalled();
});

it("reopens a development discussion from chat history without starting a run", () => {
  activeNode = { ...review, key: "production" };
  buildQuery = "&view=discussion";
  render(<ProductionWorkbench project={trackingProject} />);
  expect(screen.getByRole("tab", { name: "Node discussion" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("link", { name: "Shared in project chat history" })).toHaveAttribute(
    "href",
    "/projects/launch?tab=chats",
  );
  expect(controls.start).not.toHaveBeenCalled();
});

it("opens the first ready milestone and lists only eligible sign-offs for the responsible member", () => {
  const blocked = { ...review, key: "production", required_inputs: ["review"] };
  const assigned = { ...review, owner_user_id: "reviewer" };
  expect(nextMilestone([blocked, assigned])).toBe(assigned);
  expect(pendingSignoffs([blocked, assigned], "reviewer", "owner")).toEqual([
    { node: assigned, item: art },
  ]);
  expect(pendingSignoffs([assigned], "owner", "owner")).toEqual([]);
  expect(pendingSignoffs([review], "owner", "owner")).toHaveLength(1);
});

it("updates the next handler in place when Workbench completes the adjusted step", () => {
  activeNode = { ...review, key: "production" };
  const waiting: ExecutionView = {
    id: "run-1",
    external_id: "workbench-1",
    objective: "Build from the signed prototype",
    input_versions: {},
    url: "http://localhost:18016/task-mode",
    status: "parked",
    checked_at: null,
    build_receipt: null,
    steps: [
      { id: "preflight", title: "Check release scripts", status: "done", dependencies: [] },
      { id: "approve", title: "Review preflight results", status: "waiting", dependencies: [] },
    ],
    attention: [{ step_id: "approve", kind: "approval" }],
  };
  runs = [waiting];
  const props = {
    project: { ...trackingProject, can_use: true, can_edit: true },
  };
  const flow = {
    id: "flow",
    project_id: props.project.id,
    template_key: "mobile-game",
    template_version: 1,
    nodes: [activeNode],
  };
  const view = (
    <MilestoneExecution
      node={activeNode}
      flow={flow}
      canStart
      blocked={false}
      milestoneOwner="self"
    />
  );
  const { rerender } = render(view);
  expect(screen.getByRole("status")).toHaveTextContent(
    "A Workbench approver needs to review “Review preflight results”.",
  );
  expect(screen.getByText("Waiting for approval")).toBeVisible();
  expect(screen.getByRole("list", { name: "Execution steps" })).toHaveTextContent(
    "Review preflight resultsWaiting",
  );
  expect(screen.queryByRole("button", { name: "Hand off to Workbench" })).toBeNull();
  expect(screen.getByRole("link", { name: "Open Workbench" })).toBeVisible();

  runs = [
    {
      ...waiting,
      status: "finished",
      steps: waiting.steps.map((step) => ({ ...step, status: "done" })),
      attention: [],
      build_receipt: {
        target: "web",
        prototype_sha256: "a".repeat(64),
        build_sha256: "b".repeat(64),
      },
    },
  ];
  rerender(
    <MilestoneExecution
      node={activeNode}
      flow={flow}
      canStart
      blocked={false}
      milestoneOwner="self"
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Review the development deliverables for this milestone.",
  );
  expect(screen.getByRole("heading", { name: "Web build receipt" })).toBeVisible();
});

it("shows a single sign-off for the exact build opened from the inbox", async () => {
  const onSignoff = vi.fn();
  const build_sha256 = "a".repeat(64);
  const build: ExecutionView = {
    id: "release-2",
    external_id: "release-2",
    objective: "Selected Workbench build",
    input_versions: {},
    status: "finished",
    checked_at: null,
    url: null,
    build_receipt: { target: "web", build_sha256, prototype_sha256: "b".repeat(64) },
    steps: [],
  };
  runs = [{ ...build, id: "release-1", objective: "Other build" }, build];
  const node = {
    ...review,
    key: "production",
    pending_build: {
      execution_id: build.id,
      version: "Web-latest",
      build_sha256,
      created_at: art.created_at,
    },
  };
  render(
    <MilestoneExecution
      node={node}
      flow={{
        id: "flow",
        project_id: "project",
        nodes: [node],
        template_key: "mobile-game",
        template_version: 1,
      }}
      canStart
      blocked={false}
      buildId={build.id}
      onSignoff={onSignoff}
    />,
  );
  expect(screen.queryByText("Other build")).toBeNull();
  expect(screen.queryByRole("button", { name: "Hand off to Workbench" })).toBeNull();
  expect(screen.getByText("Web-latest")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Sign off build" }));
  expect(onSignoff).toHaveBeenCalledOnce();
});

it("keeps historical outputs out of the focused build's output panel", () => {
  const build_sha256 = "a".repeat(64);
  buildQuery = "&build=release-2";
  activeNode = {
    ...review,
    key: "production",
    required_outputs: ["build"],
    deliverables: [{ ...art, kind: "build", summary: "Unrelated older build" }],
    pending_build: {
      execution_id: "release-2",
      version: "Web-latest",
      build_sha256,
      created_at: art.created_at,
    },
  };
  render(<ProductionWorkbench project={{ ...trackingProject, can_use: true }} />);
  expect(screen.getByText("Pending sign-off · Web-latest")).toBeVisible();
  expect(screen.queryByText("Unrelated older build")).toBeNull();
});

it.each(["", "&build=release-2"])(
  "opens device testing with the same signed build from the milestone or inbox (%s)",
  async (query) => {
    buildQuery = query;
    activeNode = {
      ...review,
      key: "production",
      required_outputs: ["build"],
      deliverables: [
        {
          ...art,
          kind: "build",
          version: "Web-signed",
          source: "workbench",
          external_task_id: "release-2",
          decisions: [
            {
              id: "signoff",
              dimension: "overall",
              verdict: "accepted",
              note: "",
              reviewer_user_id: "owner",
              created_at: art.created_at,
            },
          ],
        },
      ],
    };
    upstreamNodes = [
      {
        ...review,
        id: "device",
        key: "device",
        required_inputs: ["production"],
        required_outputs: ["device_report"],
        owner_name: "Device reviewer",
        deliverables: [],
      },
    ];
    render(<ProductionWorkbench project={trackingProject} />);
    expect(screen.getByText("Next up for device testing · Device reviewer")).toBeVisible();
    const navigate = vi.spyOn(history, "pushState").mockImplementation(() => undefined);
    try {
      await userEvent.click(screen.getByRole("button", { name: "Open device testing" }));
      const destination = navigate.mock.calls.at(-1)?.[2] as URL;
      expect(destination.searchParams.get("node")).toBe("device");
      expect(destination.searchParams.get("build")).toBe("release-2");
    } finally {
      navigate.mockRestore();
    }
  },
);

it("keeps device delivery registration available with the signed inputs pinned", async () => {
  const outputs = ["handoff", "work_order", "build"];
  upstreamNodes = [
    {
      ...review,
      key: "production",
      required_outputs: outputs,
      deliverables: outputs.map((kind) => ({
        ...art,
        id: kind,
        kind,
        version: "Web-signed",
        source: "workbench",
        external_task_id: "run-a",
        decisions: [
          {
            id: "decision-" + kind,
            dimension: "overall",
            verdict: "accepted",
            note: "",
            reviewer_user_id: "owner",
            created_at: art.created_at,
          },
        ],
      })),
    },
  ];
  activeNode = {
    ...review,
    id: "device",
    key: "device",
    required_inputs: ["production"],
    required_outputs: ["install_package", "device_report"],
    owner_name: "Test Owner",
    deliverables: [],
  };
  render(<ProductionWorkbench project={{ ...trackingProject, can_use: true }} />);
  expect(screen.getByText("Device testing owner · Test Owner")).toBeVisible();
  const register = screen.getByRole("button", { name: "Register candidate version" });
  expect(register.className).not.toMatch(/mobileRegister/);
  await userEvent.click(register);
  const frozen = screen
    .getAllByRole<HTMLSelectElement>("combobox")
    .filter((field) => field.disabled);
  expect(frozen.map((field) => field.value)).toEqual(outputs);
});

it("keeps the checklist readable and all write actions hidden for a project viewer", () => {
  render(<ProductionWorkbench project={{ ...trackingProject, can_use: false, can_edit: false }} />);
  expect(screen.getByText("Palette change")).toBeVisible();
  expect(screen.getByText("Gameplay review")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Start node discussion" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Register candidate version" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("starts the selected node discussion and signs the art item on its own revision", async () => {
  const user = userEvent.setup();
  render(<ProductionWorkbench project={{ ...trackingProject, can_use: true, can_edit: true }} />);
  await user.click(screen.getByRole("button", { name: "Start node discussion" }));
  expect(controls.open).toHaveBeenCalledWith(expect.objectContaining({ nodeKey: "review" }));
  await user.click(screen.getByRole("button", { name: "Accept this aspect" }));
  expect(controls.decide.mock.calls.at(0)?.[0]).toEqual({
    nodeKey: "review",
    deliverableId: "v1",
    data: { dimension: "art", verdict: "accepted", note: "", expected_node_revision: 3 },
  });
});

it("requires all current item types and preserves a signed historical milestone as a selectable input", () => {
  const decision = {
    id: "d",
    dimension: "art" as const,
    verdict: "accepted" as const,
    note: "",
    reviewer_user_id: "u",
    created_at: art.created_at,
  };
  const partial = { ...review, deliverables: [{ ...art, decisions: [decision] }] };
  const next = { ...review, key: "production", required_inputs: ["review"], deliverables: [] };
  expect(complete(partial)).toBe(false);
  expect(statusFor(next, [partial, next])).toBe("blocked");
  const whole = {
    ...art,
    id: "old",
    kind: "deliverable",
    legacy_whole_node: true,
    decisions: [{ ...decision, dimension: "overall" as const }],
  };
  const upgraded = { ...partial, deliverables: [whole, ...partial.deliverables] };
  expect(complete(upgraded)).toBe(true);
  expect(inputFields(next, [upgraded, next], new Set())).toEqual([
    { key: "review", stage: "review", kind: "", versions: [whole] },
  ]);
});
const pageParams = () => new URLSearchParams(location.search);
function openWorkbench(nodes: FlowNode[], query: string) {
  useCurrentLocation = true;
  const setData = (next: FlowNode[]) => {
    upstreamNodes = next.slice(0, -1);
    activeNode = next.at(-1)!;
  };
  setData(nodes);
  const client = new QueryClient();
  const ui = () => (
    <QueryClientProvider client={client}>
      <ProductionWorkbench project={trackingProject} />
    </QueryClientProvider>
  );
  history.replaceState(null, "", "/projects/launch" + query);
  const view = render(ui());
  return {
    ...view,
    go: (search: string, next?: FlowNode[]) => {
      if (next) setData(next);
      history.replaceState(null, "", "/projects/launch" + search);
      view.rerender(ui());
    },
    refresh: () => view.rerender(ui()),
  };
}
const clickButton = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));
it("restores the last milestone, follows a blocker, checks version history and recovers the cited message", () => {
  const second = {
    ...art,
    id: "v2",
    version: "RC2",
    source_message_id: "origin-message",
    input_versions: { "prototype/playable": approvedPlayable.id },
    decisions: [
      {
        ...accepted,
        id: "d1",
        dimension: "art" as const,
        verdict: "returned" as const,
        note: "wrong palette",
      },
      { ...accepted, id: "d2", dimension: "performance" as const },
    ],
  };
  const node = {
    ...review,
    conversation_id: "bound",
    deliverables: [art, second],
    required_inputs: ["prototype"],
  };
  const incomplete = { ...prototype, deliverables: [] };
  localStorage.setItem("project-milestone:launch", "review");
  const view = openWorkbench([incomplete, node], "");
  expect(pageParams().get("node")).toBe("review");
  view.refresh();
  clickButton("View missing inputs");
  expect(pageParams().get("node")).toBe("prototype");
  view.go("?node=review", [prototype, node]);
  clickButton("View requested changes");
  expect(pageParams().get("version")).toBe("v2");
  view.refresh();
  fireEvent.change(screen.getByLabelText("Version"), { target: { value: "v1" } });
  expect(pageParams().get("version")).toBe("v1");
  view.go("?node=review&version=v2");
  clickButton("Locate source message");
  expect(screen.getByText("origin-message")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Message draft"), { target: { value: "follow up" } });
  fireEvent.click(
    screen.getByRole("button", { name: /Playable prototype · Playable prototype · Game v1/ }),
  );
  expect(pageParams().get("version")).toBe("playable-1");
  view.go("?node=review&version=v2");
  fireEvent.click(screen.getByText(/wrong palette/, { selector: "span" }).closest("button")!);
  expect(pageParams().get("version")).toBe("v2");
  clickButton("Milestone outputs");
  clickButton("Current milestone");
  fireEvent.click(
    within(screen.getByRole("navigation")).getByRole("button", { name: /Playable prototype/ }),
  );
  expect(pageParams().get("node")).toBe("prototype");
  view.refresh();
  clickButton("Review this playable version");
  expect(pageParams().get("playable")).toBe("playable-1");
  view.go("?node=prototype");
  clickButton("Open next milestone");
  expect(pageParams().get("node")).toBe("review");
});
it("registers from a milestone, cancels a draft, and opens the returned candidate", () => {
  const node = { ...review, deliverables: [] };
  const view = openWorkbench([node], "?node=review");
  const stage = screen.getByRole("region", { name: "Node discussion" });
  fireEvent.click(within(stage).getByRole("button", { name: "Register candidate version" }));
  view.refresh();
  fireEvent.change(screen.getByLabelText("Delivery item"), { target: { value: "art_review" } });
  expect(pageParams().get("item")).toBe("art_review");
  view.refresh();
  clickButton("Cancel");
  expect(screen.queryByLabelText("Delivery item")).toBeNull();
  const outputs = screen.getByRole("complementary");
  fireEvent.click(within(outputs).getByRole("button", { name: "Register candidate version" }));
  view.refresh();
  const version = screen.getByRole("textbox", { name: "Version" });
  fireEvent.change(version, { target: { value: "RC" } });
  fireEvent.submit(version.closest("form")!);
  const added = { ...art, id: "new", kind: pageParams().get("item")!, version: "RC" };
  act(() =>
    controls.add.mock.lastCall?.[1].onSuccess(projectFlow({ ...node, deliverables: [added] })),
  );
  expect(pageParams().get("version")).toBe("new");
  expect(screen.queryByLabelText("Delivery item")).toBeNull();
  clickButton(/Gameplay review.*awaiting/i);
  expect(pageParams().get("item")).toBe("gameplay_review");
});
it("links each signed review to its playable and releases a fully reviewed version to development", () => {
  const signedArt = {
    ...art,
    input_versions: { "prototype/playable": "playable-1" },
    decisions: [{ ...accepted, dimension: "art" as const }],
  };
  const signedGameplay = {
    ...signedArt,
    id: "game",
    kind: "gameplay_review",
    decisions: [{ ...accepted, dimension: "gameplay" as const }],
  };
  const node = { ...review, deliverables: [signedArt] };
  const downstream = {
    ...production,
    required_inputs: ["review"],
    deliverables: [{ ...art, input_versions: { "review/art_review": signedArt.id } }],
  };
  const nodes = [prototype, node, downstream];
  const view = openWorkbench(nodes, "?node=review&playable=playable-1&version=v1");
  clickButton("Continue to Gameplay review");
  expect(pageParams().get("item")).toBe("gameplay_review");
  view.go("?node=review&playable=playable-1&version=v1", [
    prototype,
    { ...node, deliverables: [signedArt, signedGameplay] },
    downstream,
  ]);
  clickButton("Hand off Game v1 to Workbench");
  expect(pageParams().get("node")).toBe("production");
  view.refresh();
  expect(screen.getAllByText(/Game v1/).length).toBeGreaterThan(0);
});
const taskRun: ExecutionView = {
  id: "run-1",
  external_id: "t-1",
  status: "finished",
  objective: "Rebuild v1",
  url: null,
  checked_at: null,
  steps: [{ id: "check", title: "Check", status: "done", dependencies: [] }],
  attention: [{ step_id: "check", kind: "approval" }],
  input_versions: {},
  build_receipt: { target: "web", build_sha256: "a".repeat(64), prototype_sha256: "b".repeat(64) },
};
it("reviews external and native execution output separately and signs only the matching build receipt", () => {
  runs = [taskRun];
  nativeIds = ["native-1", "native-2"];
  const node = {
    ...production,
    required_inputs: [],
    owner_user_id: "me",
    pending_build: {
      execution_id: taskRun.id,
      version: "Web-rc1",
      build_sha256: taskRun.build_receipt!.build_sha256,
      created_at: art.created_at,
    },
    deliverables: [
      { ...art, kind: "build", source: "workbench", external_task_id: taskRun.external_id },
    ],
  };
  useAuthStore.setState({
    user: { id: "me", email: "test@example.com", is_active: true, created_at: art.created_at },
  });
  const view = openWorkbench([node], "?node=production");
  fireEvent.change(screen.getByLabelText("Project workflow runs"), {
    target: { value: "native-2" },
  });
  expect(pageParams().get("run")).toBe("native-2");
  clickButton(/Back to milestone/i);
  const nativeButton = screen
    .getAllByRole("button", { name: "View run deliverables and approvals" })
    .at(-1)!;
  fireEvent.click(nativeButton);
  clickButton(/Back to milestone/i);
  const selector = screen.getByLabelText("Run deliverables and approvals");
  fireEvent.change(selector, { target: { value: taskRun.id } });
  expect(selector).toHaveValue(taskRun.id);
  fireEvent.change(selector, { target: { value: "" } });
  fireEvent.click(
    screen.getAllByRole("button", { name: "View run deliverables and approvals" })[0]!,
  );
  expect(screen.getByLabelText("Run deliverables and approvals")).toHaveValue(taskRun.id);
  fireEvent.click(screen.getAllByRole("button", { name: "Sign off build" })[0]!);
  expect(controls.signoff.mock.lastCall?.[0]).toEqual({
    executionId: taskRun.id,
    data: {
      build_sha256: taskRun.build_receipt!.build_sha256,
      expected_node_revision: node.revision,
    },
  });
  act(() => controls.signoff.mock.lastCall?.[1].onSuccess());
  expect(pageParams().get("build")).toBe(taskRun.id);
  view.go("?node=prototype", [
    {
      ...prototype,
      deliverables: [{ ...approvedPlayable, external_task_id: taskRun.external_id, decisions: [] }],
    },
  ]);
  clickButton("Review this version");
  view.go("?node=prototype", [{ ...prototype, deliverables: [] }]);
  clickButton("Open execution");
  view.go("?node=prototype&view=execution", [
    {
      ...prototype,
      deliverables: [{ ...approvedPlayable, external_task_id: taskRun.external_id }],
    },
  ]);
  clickButton(/View this run’s deliverable/);
  expect(pageParams().get("version")).toBe(approvedPlayable.id);
});

const accepted: DeliverableVersion["decisions"][number] = {
  id: "accept",
  dimension: "overall",
  verdict: "accepted",
  note: "",
  reviewer_user_id: "owner",
  created_at: art.created_at,
};
const approvedPlayable: DeliverableVersion = {
  ...art,
  id: "playable-1",
  kind: "playable",
  version: "Game v1",
  decisions: [accepted],
};
const prototype: FlowNode = {
  ...review,
  key: "prototype",
  id: "proto",
  required_outputs: ["playable"],
  deliverables: [approvedPlayable],
};
const production: FlowNode = {
  ...review,
  key: "production",
  id: "prod",
  required_outputs: ["build"],
  required_inputs: ["prototype"],
};
const projectFlow = (...nodes: FlowNode[]): ProjectFlow => ({
  id: "flow",
  project_id: "launch",
  template_key: "mobile-game",
  template_version: 1,
  nodes,
});
it("retries a failed production flow after its loading state", () => {
  loadState = "loading";
  const view = render(<ProductionWorkbench project={trackingProject} />);
  expect(screen.getByText(/loading project/i)).toBeVisible();
  loadState = "error";
  view.rerender(<ProductionWorkbench project={trackingProject} />);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(controls.refetch).toHaveBeenCalledOnce();
});
it("records a device issue against the chosen H5 preview", () => {
  const build = { ...art, kind: "build", id: "build", external_task_id: "task" };
  const first = {
    ...art,
    kind: "h5_preview",
    id: "a",
    version: "v1",
    reference_url: "https://example.org/h5/",
    input_versions: { "production/build": "build" },
    external_task_id: "task",
  };
  const recent = { ...first, id: "b", version: "v2" };
  const device = { ...review, key: "device", deliverables: [first, recent] };
  const playtest = buildPlaytest(device, build);
  assert(playtest);
  const toggle = vi.fn(),
    select = vi.fn();
  const data = playtest;
  function Host({ recording }: { recording: boolean }) {
    const { addDeliverable } = useProjectFlow("launch");
    return (
      <DevicePlaytest
        playtest={data}
        node={device}
        canRecord
        recording={recording}
        onRecordingChange={toggle}
        save={addDeliverable}
        onSelect={select}
      />
    );
  }
  const view = render(<Host recording={false} />);
  fireEvent.change(screen.getByLabelText("H5 preview version"), { target: { value: "a" } });
  expect(select).toHaveBeenCalledWith("a");
  fireEvent.click(screen.getByRole("link", { name: "Play H5" }));
  expect(toggle).toHaveBeenCalledWith(true);
  view.rerender(<Host recording />);
  const record = screen.getByRole("button", { name: "Record playtest result" });
  fireEvent.submit(record.closest("form")!);
  expect(controls.add).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(toggle).toHaveBeenCalledWith(false);
  fireEvent.change(screen.getByLabelText("Playtest result"), { target: { value: "issue" } });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "  tap fails  " } });
  fireEvent.click(record);
  const [request, options] = controls.add.mock.lastCall!;
  expect(request.data).toMatchObject({
    kind: "h5_issue",
    summary: "tap fails",
    external_task_id: "b",
    input_versions: { "production/build": "build" },
    expected_node_revision: 3,
  });
  act(() => options.onSuccess());
  expect(screen.getByRole("status")).toHaveTextContent(/recorded/);
});
it("registers a candidate with selected revisions, traceability and a matching returned version", () => {
  const candidateNode = { ...review, required_inputs: ["prototype"] };
  const legacy = { ...approvedPlayable, id: "legacy", legacy_whole_node: true, version: "old" };
  const nodes = [{ ...prototype, deliverables: [approvedPlayable, legacy] }, candidateNode];
  const saved = vi.fn(),
    close = vi.fn(),
    changeKind = vi.fn();
  function Host({ pinned }: { pinned?: boolean }) {
    const actions = useProjectFlow("launch");
    return (
      <RegisterDelivery
        node={candidateNode}
        nodes={nodes}
        actions={actions}
        kind="art_review"
        sourceId="msg"
        onClose={close}
        onSaved={saved}
        onSelectKind={changeKind}
        playableId={pinned ? approvedPlayable.id : undefined}
      />
    );
  }
  const view = render(<Host />);
  const kind = screen.getByLabelText("Delivery item");
  fireEvent.change(kind, { target: { value: "gameplay_review" } });
  expect(changeKind).toHaveBeenCalledWith("gameplay_review");
  const legacySwitch = screen.getByRole("checkbox");
  fireEvent.click(legacySwitch);
  fireEvent.click(legacySwitch);
  const [version, summary, url, task] = screen.getAllByRole("textbox");
  const form = version!.closest("form")!;
  fireEvent.submit(form);
  expect(controls.add).not.toHaveBeenCalled();
  for (const [el, value] of [
    [version, "  RC  "],
    [summary, "  Checked  "],
    [url, "https://example.org/game"],
    [task, " PROTO "],
  ] as const)
    fireEvent.change(el!, { target: { value } });
  fireEvent.change(screen.getAllByRole("combobox")[1]!, { target: { value: approvedPlayable.id } });
  expect(screen.getAllByRole("combobox")[1]).toHaveValue(approvedPlayable.id);
  fireEvent.submit(form);
  const [req, opts] = controls.add.mock.lastCall!;
  expect(req.data).toMatchObject({
    kind: "art_review",
    version: "RC",
    summary: "Checked",
    external_task_id: "PROTO",
    reference_url: "https://example.org/game",
    source_message_id: "msg",
    input_versions: { "prototype/playable": "playable-1" },
  });
  opts.onSuccess(projectFlow({ ...candidateNode, deliverables: [{ ...art, version: "RC" }] }));
  expect(saved).toHaveBeenCalledWith(art.id);
  opts.onSuccess(projectFlow(candidateNode));
  expect(close).toHaveBeenCalledOnce();
  view.rerender(<Host pinned />);
  expect(screen.getAllByRole("combobox")[1]).toBeDisabled();
});
it("requires evidence for a return and preserves independent review decisions", () => {
  const legacy = {
    ...approvedPlayable,
    kind: "legacy",
    legacy_whole_node: true,
    decisions: [{ ...accepted, dimension: "gameplay" as const }],
  };
  function Host({ version }: { version: DeliverableVersion }) {
    const actions = useProjectFlow("launch");
    return <DeliveryReview node={review} version={version} actions={actions} />;
  }
  const view = render(<Host version={legacy} />);
  expect(screen.getAllByRole("button")[0]).toBeDisabled();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "gameplay" } });
  expect(screen.getByText(/already|has a decision/)).toBeVisible();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "art" } });
  const [accept, request] = screen.getAllByRole("button");
  expect(request).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "  wrong palette  " } });
  fireEvent.click(request!);
  const [payload, options] = controls.decide.mock.lastCall!;
  expect(payload.data).toEqual({
    dimension: "art",
    verdict: "returned",
    note: "wrong palette",
    expected_node_revision: 3,
  });
  act(() => options.onSuccess());
  expect(screen.getByRole("textbox")).toHaveValue("");
  fireEvent.click(accept!);
  expect(controls.decide.mock.lastCall?.[0].data.verdict).toBe("accepted");
  view.rerender(<Host version={approvedPlayable} />);
  expect(view.container).toBeEmptyDOMElement();
});
it("confirms the execution objective and inputs, navigates output and handles unavailable execution data", () => {
  const old = { ...approvedPlayable, id: "old", version: "Game v0" };
  const flow = projectFlow({ ...prototype, deliverables: [old, approvedPlayable] }, production);
  const read = vi.fn(() => "  draft objective  "),
    viewOutput = vi.fn(),
    viewRun = vi.fn();
  const host = () => (
    <MilestoneExecution
      node={production}
      flow={flow}
      canStart
      blocked={false}
      readDiscussionDraft={read}
      onViewOutput={viewOutput}
      onViewRun={viewRun}
    />
  );
  const view = render(host());
  const open = () => fireEvent.click(screen.getByRole("button", { name: "Hand off to Workbench" }));
  open();
  expect(screen.getByRole("textbox")).toHaveValue("draft objective");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  open();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "  publish  " } });
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "playable-1" } });
  fireEvent.submit(screen.getByRole("textbox").closest("form")!);
  expect(controls.start.mock.lastCall?.[0]).toEqual({
    objective: "publish",
    input_versions: { "prototype/playable": "playable-1" },
  });
  act(() => controls.start.mock.lastCall?.[1].onSuccess());
  expect(screen.queryByRole("textbox")).toBeNull();
  const completed: ExecutionView = {
    id: "r",
    external_id: "t",
    objective: "Build",
    status: "finished",
    url: null,
    checked_at: null,
    steps: [],
    input_versions: {},
    build_receipt: null,
    prototype_sha256: "abc",
  };
  const failed = { ...completed, id: "old", status: "failed" };
  runs = [completed, failed];
  const linked = { ...production, deliverables: [{ ...art, external_task_id: "t" }] };
  view.rerender(
    <MilestoneExecution
      node={linked}
      flow={flow}
      canStart
      blocked={false}
      onViewRun={viewRun}
      onViewOutput={viewOutput}
    />,
  );
  expect(screen.getByText(/waiting for a verified/i)).toBeVisible();
  expect(screen.getByText(/operator needs to check/i)).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: /view this run/i })[0]!);
  expect(viewOutput).toHaveBeenCalledWith("t");
  fireEvent.click(screen.getAllByRole("button", { name: /run deliverables/i })[0]!);
  expect(viewRun).toHaveBeenCalledWith("r");
  executionsEnabled = false;
  executionError = true;
  view.rerender(host());
  expect(screen.getByRole("alert")).toBeVisible();
  executionError = false;
  view.rerender(host());
  expect(screen.getByRole("status")).toBeVisible();
});

it("hands off only the signed reviews for the playable version opened by the user", async () => {
  const approval = (dimension: "overall" | "art" | "gameplay") => ({
    id: "approval",
    dimension,
    verdict: "accepted" as const,
    note: "",
    reviewer_user_id: "reviewer",
    created_at: art.created_at,
  });
  const prototype: FlowNode = {
    ...review,
    id: "prototype-node",
    key: "prototype",
    required_outputs: ["playable"],
    deliverables: ["ZIP-3", "ZIP-4"].map((id) => ({
      ...art,
      id,
      version: id,
      kind: "playable",
      decisions: [approval("overall")],
    })),
  };
  const reviews: FlowNode = {
    ...review,
    required_outputs: ["gameplay_review", "art_review", "limitations"],
    deliverables: [
      { kind: "gameplay_review", dimension: "gameplay" },
      { kind: "art_review", dimension: "art" },
      { kind: "limitations", dimension: "overall" },
    ].flatMap(({ kind, dimension }) =>
      ["ZIP-3", "ZIP-4"].map((id) => ({
        ...art,
        id: `${id}-${kind}`,
        version: `${id}-${kind}`,
        kind,
        input_versions: { "prototype/playable": id },
        decisions: [approval(dimension as "gameplay" | "art" | "overall")],
      })),
    ),
  };
  const production: FlowNode = {
    ...review,
    id: "prod",
    key: "production",
    required_inputs: ["review"],
    deliverables: [],
  };
  const flow: ProjectFlow = {
    id: "flow",
    project_id: "project",
    template_key: "mobile-game",
    template_version: 1,
    nodes: [prototype, reviews, production],
  };
  const { unmount } = render(
    <MilestoneExecution
      node={production}
      flow={flow}
      canStart
      blocked={false}
      playableId="ZIP-3"
    />,
  );
  expect(screen.getByText("Signed playable ZIP · ZIP-3")).toBeVisible();
  expect(screen.queryByText("ZIP-4-art_review")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Confirm Workbench handoff" }));
  expect(controls.start.mock.calls[0]?.[0].input_versions).toEqual({
    "review/gameplay_review": "ZIP-3-gameplay_review",
    "review/art_review": "ZIP-3-art_review",
    "review/limitations": "ZIP-3-limitations",
  });
  unmount();
  render(
    <MilestoneExecution
      node={production}
      flow={flow}
      canStart
      blocked={false}
      playableId="ZIP-missing"
    />,
  );
  expect(screen.queryByRole("button", { name: "Confirm Workbench handoff" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("This package needs signed reviews");
});

it("holds a review out of the inbox while its exact playable input still needs sign-off", () => {
  const old = {
    ...art,
    id: "old-playable",
    kind: "playable",
    decisions: [
      {
        id: "approval",
        dimension: "overall" as const,
        verdict: "accepted" as const,
        note: "",
        reviewer_user_id: "owner",
        created_at: art.created_at,
      },
    ],
  };
  const fresh = { ...old, id: "new-playable", decisions: [] };
  const prototype = {
    ...review,
    id: "proto-node",
    key: "prototype",
    required_outputs: ["playable"],
    deliverables: [old, fresh],
  };
  const reviewForFresh = {
    ...review,
    required_inputs: ["prototype"],
    deliverables: [{ ...art, input_versions: { "prototype/playable": fresh.id } }],
  };
  expect(pendingSignoffs([prototype, reviewForFresh], "owner", "owner")).toEqual([
    { node: prototype, item: fresh },
  ]);
});
it("opens project-scoped prototype and development archives through the file download control", () => {
  for (const [kind, path] of [
    ["playable", "prototype-" + "a".repeat(64) + ".zip"],
    ["build", "workbench-builds/agenticos-" + "b".repeat(32) + "/" + "c".repeat(64) + ".zip"],
  ]) {
    const item = {
      ...art,
      source: "workbench",
      kind: kind!,
      reference_url: "/api/projects/launch/files/raw?path=" + path,
    };
    const view = render(<CandidateReference projectId="launch" version={item} />);
    expect(screen.getByRole("button")).toBeVisible();
    view.unmount();
  }
});
it("hands a signed release to device testing and links preview revisions to their exact build", () => {
  const build = {
    ...art,
    id: "build-1",
    kind: "build",
    version: "Web-1",
    source: "workbench",
    external_task_id: "t-1",
    decisions: [accepted],
  };
  const prod = { ...production, required_inputs: [], deliverables: [build] };
  const preview = {
    ...art,
    id: "h5",
    kind: "h5_preview",
    version: "H5 v1",
    reference_url: "https://example.org/h5/",
    external_task_id: "t-1",
    input_versions: { "production/build": "build-1" },
  };
  const active = { ...preview, id: "new-h5", version: "H5 v2" };
  const pass = { ...active, id: "pass", kind: "h5_passed", external_task_id: "new-h5" };
  const device = {
    ...review,
    key: "device",
    id: "device",
    owner_user_id: "me",
    required_inputs: ["production"],
    required_outputs: ["device_report"],
    deliverables: [preview, active, pass],
  };
  useAuthStore.setState({
    user: { id: "me", email: "test@example.com", is_active: true, created_at: art.created_at },
  });
  const view = openWorkbench([prod, device], "?node=production");
  clickButton("Run again");
  expect(screen.getByRole("button", { name: "Run again" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  clickButton("Open device testing");
  expect(pageParams().get("build")).toBe("t-1");
  view.refresh();
  clickButton("Register device test output");
  expect(screen.getByLabelText("Delivery item")).toHaveValue("device_report");
  const item = screen.getByLabelText("Delivery item");
  fireEvent.change(item, { target: { value: "h5_preview" } });
  view.refresh();
  expect(item).toHaveValue("h5_preview");
  const version = screen.getByRole("textbox", { name: "Version" });
  fireEvent.change(version, { target: { value: "H5 v3" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Artifact or playtest URL" }), {
    target: { value: "https://example.org/v3" },
  });
  fireEvent.submit(version.closest("form")!);
  expect(controls.add.mock.lastCall?.[0].data.external_task_id).toBe("t-1");
  act(() =>
    controls.add.mock.lastCall?.[1].onSuccess(
      projectFlow(prod, {
        ...device,
        deliverables: [...device.deliverables, { ...active, id: "third", version: "H5 v3" }],
      }),
    ),
  );
  expect(pageParams().get("version")).toBe("third");
  view.go("?node=device&version=new-h5");
  fireEvent.change(screen.getByLabelText("H5 preview version"), { target: { value: "h5" } });
  expect(pageParams().get("version")).toBe("h5");
  fireEvent.click(screen.getByRole("link", { name: "Play H5" }));
  expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  clickButton("Cancel");
  expect(screen.queryByRole("button", { name: "Record playtest result" })).toBeNull();
});
it("handles an empty flow, opens an H5 evidence link in the work panel, and names missing review prerequisites", () => {
  function EmptyFlow() {
    const actions = useProjectFlow("launch");
    return (
      <LiveProductionWorkbench project={trackingProject} actions={actions} flow={projectFlow()} />
    );
  }
  const empty = render(<EmptyFlow />);
  expect(empty.container).toBeEmptyDOMElement();
  empty.unmount();
  const ver = { ...art, kind: "h5_preview", id: "h5" };
  const device = {
    ...review,
    id: "dev",
    key: "device",
    deliverables: [ver],
    required_outputs: ["device_report"],
  };
  const view = openWorkbench([device], "?node=device&version=h5");
  expect(screen.getByRole("button", { name: "Current milestone" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const style = {
    ...review,
    key: "style",
    id: "style",
    required_outputs: ["art_standard"],
    deliverables: [],
  };
  view.go("?node=review&playable=playable-1", [
    prototype,
    style,
    { ...review, required_inputs: ["style"] },
  ]);
  expect(within(screen.getByRole("complementary")).getByText(/Art direction/)).toBeVisible();
});
