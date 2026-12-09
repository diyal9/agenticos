import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { bffRefusal, backendFetch, BackendApiError } from "@/lib/server-api";
import { ACCESS_TOKEN_COOKIE } from "@/lib/session-cookie";
import { matchesPrototypeRun } from "@/lib/prototype-playtest";
import { PLAYTEST_FRAME_CSP } from "@/lib/playtest-frame-policy";
import type { WorkflowGraph, WorkflowNodeRunRead, WorkflowRunRead } from "@/lib/workflows/types";

export const runtime = "nodejs";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:8000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_HTML_BYTES = 20 * 1024 * 1024;

/** Serve an authorized, fingerprinted Workbench candidate as an opaque-origin document. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const projectId = params.get("project") ?? "";
  const organizationId = params.get("org") ?? "";
  const version = params.get("version") ?? "";
  const runId = params.get("run") ?? "";
  const workflowId = params.get("workflow") ?? "";
  if (
    params.size !== 5 ||
    ![projectId, organizationId, runId, workflowId].every((value) => UUID.test(value)) ||
    !SHA256.test(version)
  )
    return bffRefusal("FORBIDDEN", 403);

  const token = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  if (!token) return bffRefusal("NOT_AUTHENTICATED", 401);
  const headers = { Authorization: `Bearer ${token}`, "X-Organization-Id": organizationId };

  try {
    const [run, nodePage, versionedGraph] = await Promise.all([
      backendFetch<WorkflowRunRead>(`/api/v1/workflow-runs/${encodeURIComponent(runId)}`, {
        headers,
        cache: "no-store",
      }),
      backendFetch<{ items: WorkflowNodeRunRead[]; total: number }>(
        `/api/v1/workflow-runs/${encodeURIComponent(runId)}/nodes`,
        { headers, params: { skip: "0", limit: "500" }, cache: "no-store" },
      ),
      backendFetch<{ graph: WorkflowGraph }>(
        `/api/v1/workflow-runs/${encodeURIComponent(runId)}/graph`,
        {
          headers,
          cache: "no-store",
        },
      ),
    ]);
    if (nodePage.total > nodePage.items.length) return bffRefusal("FORBIDDEN", 403);
    if (
      !matchesPrototypeRun(
        { run, nodes: nodePage.items, graph: versionedGraph.graph },
        { projectId, organizationId, version, runId, workflowId },
        request.nextUrl.origin,
      )
    )
      return bffRefusal("FORBIDDEN", 403);

    const file = await fetch(
      `${BACKEND_URL}/api/v1/projects/${encodeURIComponent(projectId)}/files/raw?path=${encodeURIComponent(`prototype-${version}.html`)}`,
      { headers, cache: "no-store" },
    );
    if (!file.ok)
      return bffRefusal(
        file.status === 404
          ? "FILE_NOT_FOUND"
          : file.status === 403
            ? "FORBIDDEN"
            : "BACKEND_UNAVAILABLE",
        file.status,
      );
    const declared = Number(file.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_HTML_BYTES) return bffRefusal("FORBIDDEN", 403);
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength > MAX_HTML_BYTES) return bffRefusal("FORBIDDEN", 403);
    if (createHash("sha256").update(Buffer.from(bytes)).digest("hex") !== version)
      return bffRefusal("FORBIDDEN", 403);
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": PLAYTEST_FRAME_CSP,
        "X-Frame-Options": "SAMEORIGIN",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof BackendApiError) {
      return bffRefusal(
        error.status === 404
          ? "FILE_NOT_FOUND"
          : error.status === 401
            ? "NOT_AUTHENTICATED"
            : error.status === 403
              ? "FORBIDDEN"
              : "BACKEND_UNAVAILABLE",
        error.status,
      );
    }
    return bffRefusal("BACKEND_UNAVAILABLE", 502);
  }
}
