"""The deterministic compiler embedded in the native workflow that builds each draft."""

import hashlib
import json


def identifier(scope: str, name: str) -> str:
    digest = hashlib.sha256((scope + ":" + name).encode()).hexdigest()[:32]
    return digest[:8] + "-" + digest[8:12] + "-" + digest[12:16] + "-" + digest[16:20] + "-" + digest[20:]


def compile_blueprint(blueprint: dict, deployment: dict) -> dict:
    scope = deployment["workflow_id"]
    known = deployment["node_versions"]
    ids = {node["key"]: identifier(scope, node["key"]) for node in blueprint["nodes"]}
    if len(ids) != len(blueprint["nodes"]):
        raise ValueError("Duplicate logical node")

    def resolve(value):
        if isinstance(value, list):
            return [resolve(item) for item in value]
        if isinstance(value, dict):
            if set(value) == {"$agent_id"}:
                return deployment["agents"][value["$agent_id"]]["id"]
            if set(value) == {"$agent"}:
                agent = deployment["agents"][value["$agent"]]
                return {"agent_id": agent["id"], "version_id": agent["current_version_id"]}
            if set(value) == {"$workflow"}:
                return deployment["workflows"][value["$workflow"]]
            if set(value) == {"$validator"}:
                return blueprint["validator_source"] + "\nrun_action(" + repr(value["$validator"]) + ", args)\n"
            if set(value) == {"$adapter"}:
                return blueprint["adapter_source"] + "\nprepare(" + repr(value["$adapter"]) + ", args)\n"
            return {key: resolve(item) for key, item in value.items()}
        return value

    nodes = []
    labels = set()
    for index, logical in enumerate(blueprint["nodes"]):
        definition = logical["definition_id"]
        if definition not in known:
            raise ValueError("Node is not advertised by the destination: " + definition)
        if logical["label"] in labels:
            raise ValueError("Duplicate visible step label")
        labels.add(logical["label"])
        config = resolve(logical.get("config", {}))
        if definition == "code.python.simple" and len(config["code"]) > 50_000:
            raise ValueError("Compiled Python exceeds the native node contract")
        nodes.append(
            {
                "id": ids[logical["key"]],
                "definition_id": definition,
                "definition_version": known[definition],
                "label": logical["label"],
                "config": config,
                "layout": logical.get("layout", {"x": index * 330, "y": 180}),
            }
        )
    edges = []
    for index, edge in enumerate(blueprint["edges"]):
        source, source_port, target = edge
        edges.append(
            {
                "id": identifier(scope, "edge:" + str(index)),
                "source_node_id": ids[source],
                "source_port": source_port,
                "target_node_id": ids[target],
                "target_port": "in",
            }
        )
    bindings = []
    destinations = set()
    for binding in blueprint["bindings"]:
        key = (binding["target"], binding["field"])
        if key in destinations:
            raise ValueError("Duplicate input binding")
        destinations.add(key)
        if "literal" in binding:
            source = {"kind": "literal", "value": resolve(binding["literal"])}
        else:
            source = {
                "kind": "node_output",
                "node_id": ids[binding["source"]],
                "port": binding.get("port", "out"),
                "field_path": binding.get("path", []),
            }
        bindings.append({"target_node_id": ids[binding["target"]], "target_field": binding["field"], "source": source})
    graph = {"entry_node_id": ids[blueprint["entry"]], "nodes": nodes, "edges": edges, "bindings": bindings}
    text = json.dumps(graph, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return {
        "workflow_id": scope,
        "key": blueprint["key"],
        "name": blueprint["name"],
        "graph": graph,
        "graph_sha256": hashlib.sha256(text.encode()).hexdigest(),
        "definition_json": text,
        "requires_native_check": True,
        "node_count": len(nodes),
        "edge_count": len(edges),
    }


# Host-only API
def code() -> str:
    from pathlib import Path

    source = Path(__file__).read_text(encoding="utf-8").split("# Host-only API", 1)[0]
    return source + "\ncompile_blueprint(json.loads(args['blueprint']), json.loads(args['deployment']))\n"
