/** @vitest-environment node */
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backendFetch } from "@/lib/server-api";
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

function request(signedIn = true) {
  return new NextRequest(`http://localhost:3000/api/game-playtest/frame?${query}`, {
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
