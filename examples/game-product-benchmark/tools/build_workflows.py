"""Bootstrap one compiler workflow, then install only definitions produced by its real runs."""

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

from install_resources import Client

PACKAGE = Path(__file__).parents[1]
sys.path.insert(0, str(PACKAGE))


def builder_blueprint() -> dict:
    from blueprints import Flow
    from compiler import code as compiler_code

    flow = Flow("main")
    flow.data.update(key="builder", name="00 自举构建 · 游戏产品工作流")
    entry = flow.node(
        "entry",
        "trigger.manual",
        "选择逻辑蓝图和目标部署映射",
        {
            "fields": [
                {"name": "blueprint_file", "type": "file", "label": "工作流逻辑蓝图 JSON"},
                {"name": "deployment", "label": "目标组织资源映射 JSON"},
            ]
        },
    )
    read = flow.node("read", "file.read", "读取本次上传的逻辑蓝图", {"parse_as": "text", "max_bytes": 2_000_000})
    flow.bind(read, "file", entry, ["payload", "blueprint_file"])
    flow.edge(entry, read)
    compile_step = flow.node(
        "compile",
        "code.python.simple",
        "生成实际节点、版本引用与完整定义",
        {"code": compiler_code(), "max_memory_mb": 512, "timeout_seconds": 30},
    )
    flow.bind(compile_step, "args/blueprint", read, ["text"])
    flow.bind(compile_step, "args/deployment", entry, ["payload", "deployment"])
    flow.edge(read, compile_step)
    file = flow.node(
        "definition_file", "convert.text_to_file", "保存本次构建的精确定义", {"filename": "compiled-workflow.json"}
    )
    flow.bind(file, "text", compile_step, ["result", "definition_json"])
    flow.edge(compile_step, file)
    collect = flow.script("collect", "将构建结果留在本次运行", "[args['file']]")
    flow.bind(collect, "args/file", file, ["file"])
    flow.edge(file, collect)
    output = flow.node("output", "core.output", "交付定义及可复核的构建指纹")
    flow.literal(output, "text", "已生成定义。此步骤不会替代原生图校验、实跑验收或正式发布。")
    for field in ("workflow_id", "key", "graph_sha256", "node_count"):
        flow.bind(output, "structured/" + field, compile_step, ["result", field])
    flow.bind(output, "artifacts", collect, ["result"])
    flow.edge(collect, output)
    return flow.data


def wait(client: Client, run_id: str, *, seconds: int = 180) -> dict:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        run = client.call("GET", "/workflow-runs/" + run_id)
        if run["status"] in {"succeeded", "failed", "cancelled", "budget_exceeded"}:
            if run["status"] != "succeeded":
                raise RuntimeError(f"Run {run_id} {run['status']}: {run.get('error')}")
            return run
        time.sleep(1)
    raise TimeoutError("Run remains active; inspect it before starting another: " + run_id)


def verify_receipt(remote: dict, prior: dict, key: str) -> None:
    """Never overwrite a draft or publication changed since this installer's last write."""
    if remote["draft_revision"] != prior["draft_revision"]:
        raise RuntimeError("Workflow draft changed outside this installation: " + key)
    published = prior.get("candidate_publication")
    if published and remote.get("current_version_id") != published["id"]:
        raise RuntimeError("Workflow publication changed outside this installation: " + key)
    if prior.get("native_graph_sha256") and graph_digest(remote["draft_graph"]) != prior["native_graph_sha256"]:
        raise RuntimeError("Workflow graph differs from the installation receipt: " + key)


def graph_digest(graph: dict) -> str:
    return hashlib.sha256(json.dumps(graph, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def main() -> None:
    from blueprints import NAMES, blueprints
    from compiler import compile_blueprint

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://localhost:8000/api/v1")
    parser.add_argument("--organization", required=True)
    parser.add_argument("--resources", type=Path, required=True)
    parser.add_argument("--receipt", type=Path, required=True)
    parser.add_argument("--parent", required=True)
    parser.add_argument("--prepare-only", action="store_true")
    options = parser.parse_args()
    client = Client(options.api, options.organization)
    resources = json.loads(options.resources.read_text(encoding="utf-8"))
    if resources["organization_id"] != options.organization:
        raise RuntimeError("Resource manifest belongs to a different organization")
    receipt = {"organization_id": options.organization, "workflows": {"main": options.parent}, "builds": {}}
    if options.receipt.exists():
        receipt = json.loads(options.receipt.read_text(encoding="utf-8"))
        if receipt["organization_id"] != options.organization or receipt["workflows"]["main"] != options.parent:
            raise RuntimeError("Build receipt belongs to another installation")

    def save() -> None:
        options.receipt.parent.mkdir(parents=True, exist_ok=True)
        options.receipt.write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8")

    existing = {item["name"]: item for item in client.listing("/workflows")}
    for key in ("01", "02", "03", "04", "builder"):
        if key in receipt["workflows"]:
            continue
        name = NAMES[key] + " · 标杆候选 v2" if key != "builder" else "00 自举构建 · 游戏产品工作流"
        if name in existing:
            raise RuntimeError("Same-name workflow has no installation receipt; refusing to adopt: " + name)
        else:
            created = client.call(
                "POST",
                "/workflows",
                {
                    "name": name,
                    "description": "受控候选，等待完整管线验收后放行。"
                    if key != "builder"
                    else "原生工作流读取蓝图，编译实际定义并留存构建文件；不代替测试及正式放行。",
                    "visibility": "private",
                    "tags": ["game-product-benchmark", "candidate-v2"],
                },
            )
        receipt["workflows"][key] = created["id"]
        save()
    catalog = client.call("GET", "/workflows/node-catalog")
    versions = {item["id"]: item["version"] for item in catalog["items"]}
    deployment = {
        "agents": {
            key: {"id": value["id"], "current_version_id": value["current_version_id"]}
            for key, value in resources["agents"].items()
        },
        "workflows": receipt["workflows"],
        "node_versions": versions,
    }
    builder_id = receipt["workflows"]["builder"]
    builder = builder_blueprint()
    builder.update(validator_source="", adapter_source="")
    builder_graph = compile_blueprint(builder, deployment | {"workflow_id": builder_id})["graph"]
    detail = client.call("GET", "/workflows/" + builder_id)
    if receipt.get("builder_state"):
        verify_receipt(detail, receipt["builder_state"], "builder")
    elif detail.get("current_version_id"):
        raise RuntimeError(
            "Published compiler has no state fingerprint; review its frozen graph before migrating the receipt"
        )
    actual_nodes = {node["id"]: node for node in (detail.get("draft_graph") or {}).get("nodes", [])}
    builder_changed = any(
        actual_nodes.get(node["id"], {}).get("config", {}).get("code") != node["config"].get("code")
        for node in builder_graph["nodes"]
        if node["definition_id"] == "code.python.simple"
    )
    if builder_changed or detail.get("current_version_id") is None:
        detail = client.call(
            "PATCH",
            f"/workflows/{builder_id}/draft",
            {
                "expected_revision": detail["draft_revision"],
                "graph": builder_graph,
            },
        )
    checked = client.call("GET", f"/workflows/{builder_id}/check")
    if not checked["graph_valid"]:
        raise RuntimeError("Builder graph invalid: " + json.dumps(checked, ensure_ascii=False))
    if builder_changed or detail.get("current_version_id") is None:
        client.call(
            "POST",
            f"/workflows/{builder_id}/publish",
            {
                "expected_revision": detail["draft_revision"],
                "note": "Refresh the deterministic workflow compiler",
            },
        )
    detail = client.call("GET", "/workflows/" + builder_id)
    receipt["builder_state"] = {
        "draft_revision": detail["draft_revision"],
        "native_graph_sha256": graph_digest(detail["draft_graph"]),
        "candidate_publication": {"id": detail["current_version_id"]},
    }
    receipt["builder_check"] = checked
    save()
    print("Compiler workflow ready", builder_id, flush=True)
    if options.prepare_only:
        return
    for blueprint in blueprints():
        key = blueprint["key"]
        destination = receipt["workflows"][key]
        configured = deployment | {"workflow_id": destination}
        source_digest = hashlib.sha256(
            json.dumps([blueprint, configured], sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest()
        prior = receipt["builds"].get(key)
        remote = client.call("GET", "/workflows/" + destination)
        if prior and prior.get("pending") and not prior.get("installed"):
            if remote["draft_revision"] != prior["pending"]["expected_revision"]:
                raise RuntimeError("Interrupted installation requires graph review: " + key)
        if prior and prior.get("installed"):
            verify_receipt(remote, prior, key)
            if prior.get("source_digest") == source_digest:
                print("Reusing a verified workflow build; details remain in the receipt", flush=True)
                continue
        start = {"workflow_id": builder_id, "mode": "test", "input": {"deployment": json.dumps(configured)}}
        response = client.session.post(
            client.base_url + "/workflow-runs/with-files",
            data=[("start", json.dumps(start)), ("fields", "blueprint_file")],
            files=[
                (
                    "files",
                    (key + "-blueprint.json", json.dumps(blueprint, ensure_ascii=False).encode(), "application/json"),
                )
            ],
            timeout=40,
        )
        response.raise_for_status()
        run_id = response.json()["id"]
        pending = {"run_id": run_id, "source_digest": source_digest, "expected_revision": remote["draft_revision"]}
        receipt["builds"][key] = (prior or {}) | {"pending": pending}
        save()
        run = wait(client, run_id)
        file = run["output"]["artifacts"][0]
        response = client.session.get(client.base_url + f"/workflow-runs/{run_id}/files/{file['file_id']}", timeout=30)
        response.raise_for_status()
        raw = response.content
        actual_digest = hashlib.sha256(raw).hexdigest()
        if actual_digest != run["output"]["structured"]["graph_sha256"]:
            raise RuntimeError("Downloaded definition differs from its compiler output")
        graph = json.loads(raw)
        options.receipt.with_name(key + "-compiled-graph.json").write_bytes(raw)
        detail = client.call(
            "PATCH", f"/workflows/{destination}/draft", {"graph": graph, "expected_revision": remote["draft_revision"]}
        )
        checked = client.call("GET", f"/workflows/{destination}/check")
        completed = dict(
            run_id=run_id,
            source_digest=source_digest,
            installed=False,
            graph_sha256=actual_digest,
            draft_revision=detail["draft_revision"],
            native_graph_sha256=graph_digest(detail["draft_graph"]),
            check=checked,
        )
        save()
        if not checked["graph_valid"]:
            raise RuntimeError(key + " native graph check failed: " + json.dumps(checked, ensure_ascii=False))
        if key != "main":
            published = client.call(
                "POST",
                f"/workflows/{destination}/publish",
                {"expected_revision": detail["draft_revision"], "note": "私有验收候选；构建器运行 " + run_id},
            )
            completed["candidate_publication"] = published
        completed["installed"] = True
        receipt["builds"][key] = completed
        save()
        print("Built and checked a workflow; audit identifiers remain in the receipt", flush=True)


if __name__ == "__main__":
    main()
