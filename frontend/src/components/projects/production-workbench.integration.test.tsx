import { render, screen } from "@testing-library/react";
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
import { ProductionWorkbench } from "./production-workbench";
import { CandidateReference } from "./flow-delivery";
import { MilestoneExecution } from "./milestone-execution";

const controls = vi.hoisted(() => ({
  open: vi.fn(),
  decide: vi.fn(),
  add: vi.fn(),
  start: vi.fn(),
  initialize: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(`node=${activeNode.key}${buildQuery}`),
}));
vi.mock("./flow-node-chat", () => ({ FlowNodeChat: () => null }));
vi.mock("@/hooks/use-project-flow", () => ({
  useProjectFlow: () => ({
    data: configured ? { nodes: [...upstreamNodes, activeNode] } : null,
    initialize: { mutate: controls.initialize },
    openDiscussion: { mutate: controls.open },
    decide: { mutate: controls.decide },
    addDeliverable: { mutate: controls.add },
  }),
  useProjectExecutions: () => ({
    query: { data: { enabled: true, runs } },
    start: { mutate: controls.start },
  }),
  useMilestoneWorkflow: () => ({ query: { data: null }, start: { mutate: vi.fn() } }),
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
