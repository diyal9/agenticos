/** @vitest-environment node */
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BackendApiError, backendFetch } from "@/lib/server-api";
import { PLAYTEST_FRAME_CSP } from "@/lib/playtest-frame-policy";
import { GET } from "./route";

vi.mock("@/lib/server-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server-api")>("@/lib/server-api");
  return { ...actual, backendFetch: vi.fn() };
});

const project = "00000000-0000-4000-8000-000000000001";
const org = "00000000-0000-4000-8000-000000000002";
const workflow = "00000000-0000-4000-8000-000000000003";
const run = "00000000-0000-4000-8000-000000000004";
const html =
  '<!doctype html><button id="launch" disabled>开战</button><script>document.getElementById("launch").disabled=false</script>';
const version = createHash("sha256").update(html).digest("hex");
const query = `project=${project}&org=${org}&version=${version}&run=${run}&workflow=${workflow}`;
const candidateUrl = `/game-playtest?${query}`;

function request(signedIn = true, params = query) {
  return new NextRequest(`http://localhost:3000/api/game-playtest/frame?${params}`, {
    headers: signedIn ? { cookie: "agenticos_access_token=token" } : {},
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(backendFetch).mockImplementation(async (endpoint) => {
    if (endpoint.endsWith("/graph"))
      return {
        graph: {
          nodes: [{ id: "node", definition_id: "workbench.prototype", definition_version: 2 }],
        },
      };
    if (endpoint.endsWith("/nodes"))
      return {
        items: [
          {
            node_instance_id: "node",
            status: "succeeded",
            output: {
              project_id: project,
              sha256: version,
              url: candidateUrl,
              file: { kind: "file", file_id: "file" },
            },
          },
        ],
        total: 1,
      };
    return { id: run, workflow_id: workflow };
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(html, { status: 200 })));
});

afterEach(() => vi.unstubAllGlobals());

it("serves only the authorized exact bytes with an independent opaque-frame policy", async () => {
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(html);
  expect(response.headers.get("Content-Security-Policy")).toBe(PLAYTEST_FRAME_CSP);
  expect(response.headers.get("Content-Security-Policy")).toContain("sandbox allow-scripts");
  expect(response.headers.get("Content-Security-Policy")).not.toContain("allow-same-origin");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(vi.mocked(fetch)).toHaveBeenCalledWith(
    expect.stringContaining(`/projects/${project}/files/raw?path=prototype-${version}.html`),
    expect.objectContaining({
      headers: { Authorization: "Bearer token", "X-Organization-Id": org },
    }),
  );
});

it("refuses unsigned visits, unrelated runs, and altered candidate bytes", async () => {
  expect((await GET(request(false))).status).toBe(401);
  vi.mocked(backendFetch).mockImplementationOnce(async () => ({
    id: "another-run",
    workflow_id: workflow,
  }));
  expect((await GET(request())).status).toBe(403);
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("changed", { status: 200 })));
  expect((await GET(request())).status).toBe(403);
});

function replaceRunEvidence(
  output: Record<string, unknown> | null,
  {
    status = "succeeded",
    definitionId = "workbench.prototype",
    definitionVersion = 2,
    total = 1,
  } = {},
) {
  vi.mocked(backendFetch)
    .mockResolvedValueOnce({ id: run, workflow_id: workflow })
    .mockResolvedValueOnce({
      items: [{ node_instance_id: "node", status, output }],
      total,
    })
    .mockResolvedValueOnce({
      graph: {
        nodes: [{ id: "node", definition_id: definitionId, definition_version: definitionVersion }],
      },
    });
}

const output = {
  project_id: project,
  sha256: version,
  url: candidateUrl,
  file: { kind: "file", file_id: "file" },
};

it.each([
  query.replace(`&workflow=${workflow}`, ""),
  query.replace("project=", "unknown="),
  query.replace("org=", "unknown="),
  query.replace("version=", "unknown="),
  query.replace("run=", "unknown="),
  query.replace(project, "not-a-project-id"),
  query.replace(version, "bad-fingerprint"),
  query + "&extra=1",
])("refuses malformed frame targets before consulting the backend", async (params) => {
  expect((await GET(request(true, params))).status).toBe(403);
  expect(backendFetch).not.toHaveBeenCalled();
});

it("refuses incomplete evidence even if its first candidate matches", async () => {
  replaceRunEvidence(output, { total: 2 });
  expect((await GET(request())).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([{ status: "failed" }, { definitionId: "file.read" }, { definitionVersion: 1 }])(
  "rejects a step that cannot produce an eligible candidate",
  async (candidate) => {
    replaceRunEvidence(output, candidate);
    expect((await GET(request())).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each([
  null,
  { ...output, project_id: org },
  { ...output, sha256: "a".repeat(64) },
  { ...output, url: null },
  { ...output, url: "http://[" },
  { ...output, url: `http://elsewhere.local${candidateUrl}` },
  { ...output, url: candidateUrl.replace("/game-playtest", "/projects") },
  { ...output, url: candidateUrl + "#section" },
  { ...output, url: candidateUrl + "&extra=1" },
  { ...output, url: candidateUrl.replace(workflow, project) },
  { ...output, url: candidateUrl.replace(`workflow=${workflow}`, `project=${project}`) },
  { ...output, file: undefined },
  { ...output, file: "file" },
  { ...output, file: {} },
  { ...output, file: { kind: "other" } },
])("does not read HTML for mismatched or invalid evidence", async (candidate) => {
  replaceRunEvidence(candidate);
  expect((await GET(request())).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([403, 404, 503])("preserves file read refusals (%s)", async (status) => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status }));
  expect((await GET(request())).status).toBe(status);
});

it("refuses an oversized declared response without reading bytes", async () => {
  const file = new Response(html, { headers: { "Content-Length": String(21 * 1024 * 1024) } });
  const read = vi.spyOn(file, "arrayBuffer");
  vi.mocked(fetch).mockResolvedValue(file);
  expect((await GET(request())).status).toBe(403);
  expect(read).not.toHaveBeenCalled();
});

it("refuses oversized bytes even when no useful length was declared", async () => {
  const file = new Response(null, { headers: { "Content-Length": "unknown" } });
  vi.spyOn(file, "arrayBuffer").mockResolvedValue(new ArrayBuffer(21 * 1024 * 1024));
  vi.mocked(fetch).mockResolvedValue(file);
  expect((await GET(request())).status).toBe(403);
});

it.each([401, 403, 404, 503])(
  "preserves backend refusals without reading the file (%s)",
  async (status) => {
    vi.mocked(backendFetch).mockRejectedValueOnce(new BackendApiError(status, "Refused"));
    expect((await GET(request())).status).toBe(status);
    expect(fetch).not.toHaveBeenCalled();
  },
);

it("reports unexpected transport errors without exposing their message", async () => {
  vi.mocked(backendFetch).mockRejectedValueOnce(new Error("internal details"));
  const response = await GET(request());
  expect(response.status).toBe(502);
  expect(await response.text()).not.toContain("internal details");
});
