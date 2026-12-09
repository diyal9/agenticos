"""Install a private five-stage f9-product pilot without changing live versions.

The installer only authors and publishes native workflows. It never substitutes
for a workflow run, approval, Workbench build, or QA observation.
"""

import argparse
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import UUID, uuid5


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "f9-product-04"))
from handoff_adapter import code as handoff_code  # noqa: E402


_old_spec = importlib.util.spec_from_file_location(
    "f9_product_04_installer", ROOT / "f9-product-04" / "install.py"
)
assert _old_spec and _old_spec.loader
_old = importlib.util.module_from_spec(_old_spec)
_old_spec.loader.exec_module(_old)

SOURCE_ORGANIZATION = "61a4b063-a393-48bd-9bd2-38211f75ece2"
SOURCE_WORKFLOW = "e05f8399-73d6-4e26-818d-045159c7604e"
SOURCE_VERSION = "d93f3197-b2bd-45b5-9f9d-c8bc1a0950ae"
ENTRY = "bc6ddca8-28e2-2bb4-9d46-d51bbb02b3f8"
VERIFY_HANDOFF = "f51ea56e-a60f-e8fe-89a2-ed9ab28f096b"
TRUSTED = "5d44a21d-ae27-ab76-4798-e5402e50a75f"
READ_PACKET = "7f821325-08b7-6313-74e5-cda9aea6ac4b"
ENTRY_PACKET = "a23db6d6-a5e8-af3e-4d0a-efb4580a9068"
FILES_READY = "c48bb33b-76a4-e2c4-2d0d-0c306188f7e6"
OUTPUT = "aa393348-0a5c-c15c-eda9-faf96b3c12be"
ALT_NODES = {
    "7765f074-da33-78aa-8638-c7fc8be8fd31",  # manual alternative
    "0029082d-b0de-e29d-52a2-2fc58239eb5e",
    "7ed34335-23fa-4775-b402-b2419826104d",
    "cafb6568-37c3-592b-99f2-fcd62c39fd0f",
    "4b4724a3-c976-a580-b0b7-a88027009636",
    "0750baff-ed1f-9f02-c574-8a374fd157d8",
    "34ccbc23-2e11-6a50-4103-a2be2e27812b",
}


def adapt_locked_04(source: dict, deployment: dict) -> dict:
    """Keep the accepted 04 gates, admitting only a verified 03 child packet."""
    graph = deepcopy(source)
    nodes = {node["id"]: node for node in graph["nodes"]}
    project = str(UUID(deployment["project_id"]))
    people = deployment["people"]
    recipients = {role: people[role] for role in _old.TEAMS}
    if len(set(people.values())) != 4:
        raise ValueError("04 requires four distinct named participants")
    graph["entry_node_id"] = ENTRY
    graph["nodes"] = [node for node in graph["nodes"] if node["id"] not in ALT_NODES]
    graph["edges"] = [
        item for item in graph["edges"]
        if item["source_node_id"] not in ALT_NODES
        and item["target_node_id"] not in ALT_NODES
        and (item["source_node_id"], item["target_node_id"]) != (FILES_READY, OUTPUT)
    ]
    graph["bindings"] = [
        item for item in graph["bindings"]
        if item["target_node_id"] not in ALT_NODES | {ENTRY_PACKET}
        and not (
            item["source"]["kind"] == "node_output"
            and item["source"]["node_id"] in ALT_NODES
        )
        and not (item["target_node_id"] in _old.APPROVALS and item["target_field"] == "approvers")
    ]
    nodes[ENTRY_PACKET]["config"]["code"] = "args['packet']"
    graph["edges"].append(_old.edge(UUID(project), TRUSTED, ENTRY_PACKET))
    graph["bindings"].append(_old.binding(ENTRY_PACKET, "args/packet", _old.ref(TRUSTED, "result")))
    nodes[VERIFY_HANDOFF]["config"].update(
        caller_workflow_id=deployment["workflows"]["main"],
        predecessor_workflow_id=deployment["workflows"]["03"],
    )

    replacement = {}
    for node_id, role in _old.AGENTS.items():
        old_agent = nodes[node_id]["config"]["agent"]
        target = deployment["agents"][role]
        for field in ("agent_id", "version_id"):
            replacement[old_agent[field]] = str(UUID(target[field]))
        nodes[node_id]["config"]["agent"] = target
    for node_id, role in _old.APPROVALS.items():
        if node_id not in ALT_NODES:
            nodes[node_id]["config"]["approvers"] = [people[role]]
    for item in graph["bindings"]:
        source_value = item["source"]
        if source_value["kind"] == "literal":
            value = source_value["value"]
            if isinstance(value, str) and value in replacement:
                source_value["value"] = replacement[value]
            elif isinstance(value, dict) and value.get("agent_id") in replacement:
                source_value["value"] = {key: replacement[old] for key, old in value.items()}

    # The previous source snapshot called the task/conversation BeFancy. The
    # packet contract now names the actual Workbench task that made the HTML.
    for node in graph["nodes"]:
        node["label"] = node["label"].replace("BeFancy", "Workbench")
        config = node["config"]
        for key, value in list(config.items()):
            if isinstance(value, str):
                config[key] = value.replace("befancy_conversation_url", "workbench_task_ref").replace("BeFancy", "Workbench")
    _old.read_and_hash_files(graph, UUID(project))

    # Preserve the file-bound independent review fix accepted in the 04 pilot.
    review = nodes[_old.VERIFY_REVIEW]["config"]
    code, action = review["code"].rstrip().rsplit("\n", 1)
    if action != "run_action('review', args)":
        raise ValueError("Pinned 04 review validator changed")
    review["code"] = code + "\n" + _old.REVIEW_FILE_PROVENANCE

    namespace = UUID(project)
    adapter = str(uuid5(namespace, "f9-product-0103/04-to-05"))
    call_05 = str(uuid5(namespace, "f9-product-0103/call-05"))
    right = max(node["layout"]["x"] for node in graph["nodes"])
    graph["nodes"].extend([
        {
            "id": adapter,
            "definition_id": "code.python.simple",
            "definition_version": 1,
            "label": "核验同版签版和三方回执后准备 05",
            "config": {"code": handoff_code()},
            "layout": {"x": right + 300, "y": 0},
        },
        {
            "id": call_05,
            "definition_id": "workflow.run",
            "definition_version": 1,
            "label": "进入现有 05 · 正式研发",
            "config": {
                "workflow_id": deployment["workflow_05"],
                "expected_version_id": deployment["workflow_05_version_id"],
                "wait": False,
            },
            "layout": {"x": right + 600, "y": 0},
        },
    ])
    nodes[OUTPUT]["layout"]["x"] = right + 900
    for first, second in ((FILES_READY, adapter), (adapter, call_05), (call_05, OUTPUT)):
        graph["edges"].append(_old.edge(namespace, first, second))
    graph["bindings"].extend([
        _old.binding(adapter, "args/packet", _old.ref(_old.FINALIZED, "result")),
        _old.binding(adapter, "args/expected_project_id", _old.literal(project)),
        _old.binding(adapter, "args/expected_producer", _old.literal(people["producer"])),
        _old.binding(adapter, "args/expected_recipients", _old.literal(recipients)),
        _old.binding(adapter, "args/allow_rehearsal", _old.literal(True)),
        _old.binding(call_05, "input/brief", _old.ref(adapter, "result", "brief")),
        _old.binding(OUTPUT, "structured/implementation_run_id", _old.ref(call_05, "run_id")),
        _old.binding(OUTPUT, "structured/implementation_start_status", _old.ref(call_05, "status")),
    ])
    return graph


def request(api: str, token: str, organization: str, path: str,
            method: str = "GET", body: dict | None = None) -> dict:
    payload = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    http = Request(
        api.rstrip("/") + path,
        data=payload,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "X-Organization-Id": organization,
            "Content-Type": "application/json",
        },
    )
    try:
        with urlopen(http, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"{method} {path} returned {error.code}: {error.read().decode()}") from None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("deployment", type=Path)
    parser.add_argument("--api", default="http://127.0.0.1:8000/api/v1")
    parser.add_argument("--refresh-graphs", nargs="*", choices=("01", "02", "03", "04", "main"), default=())
    options = parser.parse_args()
    deployment = json.loads(options.deployment.read_text(encoding="utf-8-sig"))
    token = sys.stdin.read().strip()
    if not token:
        parser.error("session token required on stdin")
    organization = deployment["organization_id"]

    def target(path: str, method: str = "GET", body: dict | None = None) -> dict:
        return request(options.api, token, organization, path, method, body)

    target("/projects/" + deployment["project_id"])
    downstream = target("/workflows/" + deployment["workflow_05"])
    if downstream["current_version_id"] != deployment["workflow_05_version_id"]:
        parser.error("05 version changed; review its contract before installing")
    catalog = target("/workflows/node-catalog")
    versions = {row["id"]: row["version"] for row in catalog["items"]}
    from graphs import build_graphs  # local package, imported only after setup

    keys = ("01", "02", "03", "04", "main")
    receipt_file = options.deployment.with_name("installation.json")
    receipt = (
        json.loads(receipt_file.read_text(encoding="utf-8-sig"))
        if receipt_file.exists()
        else {"project_id": deployment["project_id"], "organization_id": organization,
              "workflows": {}, "published": {}}
    )
    if (receipt["project_id"], receipt["organization_id"]) != (
        deployment["project_id"], organization
    ):
        parser.error("installation receipt belongs to another project or organization")

    def save_receipt() -> None:
        receipt_file.write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8")

    for key in keys:
        name = f"{key} f9-product · 小球对决隔离验证"
        if key not in receipt["workflows"]:
            created = target("/workflows", "POST", {"name": name, "visibility": "private"})
            receipt["workflows"][key] = created["id"]
            save_receipt()
        else:
            existing = target("/workflows/" + receipt["workflows"][key])
            if existing["name"] != name:
                parser.error("installation receipt points to a different workflow")
        deployment.setdefault("workflows", {})[key] = receipt["workflows"][key]
    source = request(
        options.api, token, SOURCE_ORGANIZATION,
        f"/workflows/{SOURCE_WORKFLOW}/versions/{SOURCE_VERSION}",
    )
    graph_deployment = deepcopy(deployment)
    graph_deployment["mode"] = "rehearsal"
    graph_deployment["producer_user_id"] = deployment["people"]["producer"]
    graph_deployment["recipient_user_ids"] = {
        role: deployment["people"][role] for role in _old.TEAMS
    }
    graph_deployment["supersedes_run_id"] = None
    graph_deployment["agents"] = {
        role: {"id": pin["agent_id"], "current_version_id": pin["version_id"]}
        for role, pin in deployment["agents"].items()
    }
    graphs = build_graphs(graph_deployment, versions)
    graphs["04"] = adapt_locked_04(source["graph"], deployment)
    results = {}
    for key in keys:
        workflow_id = deployment["workflows"][key]
        detail = target("/workflows/" + workflow_id)
        if key == "main":
            for node in graphs["main"]["nodes"]:
                if node["definition_id"] != "workflow.run":
                    continue
                phase = next(
                    phase for phase in ("01", "02", "03", "04")
                    if node["config"]["workflow_id"] == deployment["workflows"][phase]
                )
                node["config"]["expected_version_id"] = results[phase]["version_id"]
        if key in receipt["published"] and key not in options.refresh_graphs:
            if detail["current_version_id"] != receipt["published"][key]:
                parser.error("published version changed after this installation: " + key)
            results[key] = {
                "workflow_id": workflow_id,
                "version_id": receipt["published"][key],
            }
            continue
        if detail["current_version_id"] is not None and (
            key not in options.refresh_graphs
            or detail["current_version_id"] != receipt["published"].get(key)
        ):
            parser.error("unrecorded published version requires manual graph review: " + key)
        draft = target(f"/workflows/{workflow_id}/draft", "PATCH", {
            "expected_revision": detail["draft_revision"], "graph": graphs[key],
        })
        check = target(f"/workflows/{workflow_id}/check")
        if not check["graph_valid"]:
            raise RuntimeError(key + " graph invalid: " + json.dumps(check, ensure_ascii=False))
        published = target(f"/workflows/{workflow_id}/publish", "POST", {
            "expected_revision": draft["draft_revision"],
            "note": "Project-bound f9-product 01–03 to accepted 04 gates and existing 05",
        })
        results[key] = {"workflow_id": workflow_id, "version_id": published["id"]}
        receipt["published"][key] = published["id"]
        save_receipt()
        print(json.dumps({key: results[key]}), flush=True)
    project_path = "/projects/" + deployment["project_id"]
    target(project_path + "/resources", "POST", {
        "resources": [
            {"kind": "workflow", "resource_id": results[key]["workflow_id"]}
            for key in keys
        ] + [{"kind": "workflow", "resource_id": deployment["workflow_05"]}],
    })
    target(project_path + "/entrypoint", "PATCH", {"workflow_id": results["main"]["workflow_id"]})
    print(json.dumps({"project_id": deployment["project_id"], "workflows": results}))


if __name__ == "__main__":
    main()
