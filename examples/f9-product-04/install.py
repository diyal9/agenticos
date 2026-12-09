"""Install a private, project-bound copy of a published native 04 with a call to 05.

The JSON deployment manifest contains resource identifiers only. Supply a
short-lived AgenticOS session access token on stdin. This installer authors a
workflow through the same APIs as the editor. Runs and approvals use the console.
"""

import argparse
from copy import deepcopy
import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import UUID, uuid5

from handoff_adapter import code as adapter_code


MANUAL = "7765f074-da33-78aa-8638-c7fc8be8fd31"
READ = "0029082d-b0de-e29d-52a2-2fc58239eb5e"
VALIDATED_ENTRY = "0750baff-ed1f-9f02-c574-8a374fd157d8"
ENTRY_PACKET = "a23db6d6-a5e8-af3e-4d0a-efb4580a9068"
AUTHOR = "83d3a24b-539c-3f24-036f-a85a8178037d"
AUTHOR_PROMPT = "1605379a-e305-d2cd-b843-515c2cc4c596"
VERIFY_DRAFT = "d96a53d0-5af8-0c11-3a83-b28c31492d69"
VERIFY_REVIEW = "fa0d3b01-6dce-8c00-d57b-c62f4d5dac81"
FINALIZED = "aee9933d-7e1d-fe2b-0ca0-59d132c217bf"
FILES_READY = "c48bb33b-76a4-e2c4-2d0d-0c306188f7e6"
OUTPUT = "aa393348-0a5c-c15c-eda9-faf96b3c12be"
REMOVED = {
    "bc6ddca8-28e2-2bb4-9d46-d51bbb02b3f8",  # Called by another workflow
    "7f821325-08b7-6313-74e5-cda9aea6ac4b",
    "f51ea56e-a60f-e8fe-89a2-ed9ab28f096b",  # Predecessor in the source organization
    "5d44a21d-ae27-ab76-4798-e5402e50a75f",
    "34ccbc23-2e11-6a50-4103-a2be2e27812b",  # Join for the two original entry points
}
APPROVALS = {
    "cafb6568-37c3-592b-99f2-fcd62c39fd0f": "producer",
    "cd7c9d6e-4ed1-1afd-827a-08dd66ae865e": "producer",
    "2bf48df2-2aa7-9918-2279-a4c571fff179": "art",
    "9f63f28a-7f61-12ad-4869-446744483132": "server",
    "e7f51a0b-5496-751c-15eb-d0e0bde434e0": "client",
}
AGENTS = {
    "83d3a24b-539c-3f24-036f-a85a8178037d": "author",
    "91e08b95-defc-a477-f102-9deeac3ad446": "reviewer",
    "16d19548-f006-d31b-071c-c50084a11c31": "handoff",
}
PROMPT_NODES = (
    "e395e275-2fb4-7f4e-8c66-289222427b87",  # Independent review
    "d85c8a94-82e4-a8de-f9ff-13e0f538ce9d",  # Handoff audit
)
SOURCE_VERSION_ID = "d93f3197-b2bd-45b5-9f9d-c8bc1a0950ae"
TEAMS = ("art", "server", "client")
ENTRY_GUARD = r"""packet = dict(args['payload'])
packet.pop('existing_prd', None)
if any(packet[key] != args[key] for key in ('project_id', 'mode', 'producer_user_id', 'recipient_user_ids')):
    raise ValueError('PILOT_SCOPE_MISMATCH: project, mode or named participants differ from this pilot')
lines = packet['brief'].splitlines()
packet['brief'] = '\n'.join(
    'brief.md#L' + str(index + 1) + ' ' + line
    for index, line in enumerate(lines) if line.strip()
)
packet
"""
AUTHOR_CHECK_PROMPT = """import json
packet = args['packet']
header = (
    '本节点是游戏策划对既有七块 PRD 的送审检查。下面的 existing_prd 就是已提供、将原样保留的既有稿；'
    '有完整七章、需求条款和对应用例，且材料可读时，填 accepted=true、blockers=[]。'
    '不要重写稿件，不要签版，不要做独立校审。真实签版、交付、工程实施和实测均属于后续，不作为本节点缺件。'
    '游戏配置说明中提到的 v1 是原始演示配置的口径，与本次 PRD 版本号无须相同。'
    'brief.md#L 行标均指本次输入材料。需求可引用多行，验收中给定、操作和结果可能保留在 then 中，勿删减。'
    '请只返回 accepted 和 blockers。\\n'
)
context = {'version': packet['version'], 'brief': packet['brief'], 'existing_prd': args['existing_prd']}
{'prompt': header + json.dumps(context, ensure_ascii=False)}
"""
AUTHOR_CHECK_SCHEMA = {
    "type": "object",
    "properties": {
        "accepted": {"type": "boolean"},
        "blockers": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["accepted", "blockers"],
    "additionalProperties": False,
}
SOURCE_EVIDENCE = """import json
response = args['response']
draft = args['existing_prd']
if not response['accepted'] or response['blockers']:
    raise ValueError('PRD_BLOCKED: ' + json.dumps(response['blockers'], ensure_ascii=False))
lines = args['brief'].splitlines()
original = {'brief.md#L' + str(index + 1): line for index, line in enumerate(lines) if line.strip()}
sources = [section['source'] for section in draft['sections'].values()]
sources.extend(case['evidence'] for case in draft['acceptance'])
for requirement in draft['requirements']:
    sources.extend(requirement['sources'])
ids = set()
for source in sources:
    tokens = source.split()
    if not tokens or any(token not in original for token in tokens):
        raise ValueError('PRD_SOURCE_NOT_FOUND: a citation does not name an original brief line')
    ids.update(tokens)
requirements = draft['requirements']
coverage = {row['id']: [] for row in requirements}
for case in draft['acceptance']:
    covered = case['covers']
    if not covered or len(covered) != len(set(covered)):
        raise ValueError('PRD_COVERAGE_INVALID: each case needs distinct covered requirements')
    for req_id in covered:
        if req_id not in coverage:
            raise ValueError('PRD_COVERAGE_INVALID: unknown requirement ' + req_id)
        coverage[req_id].append(case['id'])
if any(not tests for tests in coverage.values()):
    raise ValueError('PRD_COVERAGE_INVALID: every requirement needs at least one acceptance case')
for row in requirements:
    row['acceptance_ids'] = coverage[row['id']]
validated = {'draft': draft, 'blockers': [], 'evidence_refs': sorted(ids)}
{'author_response': validated, 'source_quotes': {source: original[source] for source in sorted(ids)}}
"""
FILE_FINGERPRINT = """import hashlib
file = args['file']
encoded = args['text'].encode('utf-8')
if len(encoded) != file['byte_size']:
    raise ValueError('FILE_BYTES_MISMATCH: cannot hash an altered text representation')
{'sha256': hashlib.sha256(encoded).hexdigest(), 'file_id': file['file_id'], 'byte_size': len(encoded)}
"""
REVIEW_FILE_PROVENANCE = """review_response = json_value(args['draft'])
review_response['evidence_refs'] = [
    'workflow-file/' + args['document_file_id'] + '#sha256-' + args['document_sha256']
]
args['draft'] = review_response
run_action('review', args)
"""


def ref(node: str, *path: str) -> dict:
    return {
        "kind": "node_output",
        "node_id": node,
        "port": "out",
        "field_path": list(path),
    }


def literal(value: object) -> dict:
    return {"kind": "literal", "value": value}


def binding(node: str, field: str, source: dict) -> dict:
    return {"target_node_id": node, "target_field": field, "source": source}


def edge(namespace: UUID, start: str, end: str) -> dict:
    return {
        "id": str(uuid5(namespace, f"{start}/{end}")),
        "source_node_id": start,
        "source_port": "out",
        "target_node_id": end,
        "target_port": "in",
    }


def read_and_hash_files(graph: dict, namespace: UUID) -> None:
    """Adapt newer file.checksum nodes to this runtime using actual stored UTF-8 bytes."""
    for checksum in list(graph["nodes"]):
        if checksum["definition_id"] != "file.checksum":
            continue
        checksum_id = checksum["id"]
        (file_binding,) = (
            item for item in graph["bindings"] if item["target_node_id"] == checksum_id
        )
        file_ref = file_binding["source"]
        reader = str(uuid5(namespace, f"f9-product-04/read/{checksum_id}"))
        graph["nodes"].append(
            {
                "id": reader,
                "definition_id": "file.read",
                "definition_version": 1,
                "label": f"读取文件 · {checksum['label']}",
                "config": {"parse_as": "text", "max_bytes": 1_000_000},
                "layout": {**checksum["layout"], "y": checksum["layout"]["y"] - 160},
            }
        )
        (incoming,) = (
            item for item in graph["edges"] if item["target_node_id"] == checksum_id
        )
        incoming["target_node_id"] = reader
        graph["edges"].append(edge(namespace, reader, checksum_id))
        checksum.update(
            definition_id="code.python.simple", config={"code": FILE_FINGERPRINT}
        )
        file_binding["target_field"] = "args/file"
        graph["bindings"].extend(
            [
                binding(reader, "file", deepcopy(file_ref)),
                binding(checksum_id, "args/text", ref(reader, "text")),
            ]
        )
        for item in graph["bindings"]:
            source = item["source"]
            for reference in (
                source.get("parts", []) if source["kind"] == "template" else [source]
            ):
                if (
                    isinstance(reference, dict)
                    and reference.get("node_id") == checksum_id
                ):
                    reference["field_path"].insert(0, "result")


def build_graph(source: dict, deployment: dict) -> dict:
    graph = deepcopy(source)
    nodes = {node["id"]: node for node in graph["nodes"]}
    people = deployment["people"]
    if (
        set(people) != {"producer", *TEAMS}
        or len({UUID(value) for value in people.values()}) != 4
    ):
        raise ValueError("The pilot requires four distinct named participants")
    project = str(UUID(deployment["project_id"]))
    recipients = {role: people[role] for role in TEAMS}
    agent_refs = deployment["agents"]
    if len({UUID(agent_refs[role]["agent_id"]) for role in AGENTS.values()}) != 3:
        raise ValueError("Author, reviewer and handoff require distinct agents")
    replacements = {}
    for node_id, role in AGENTS.items():
        config = nodes[node_id]["config"]
        original = config["agent"]
        target = agent_refs[role]
        for field in ("agent_id", "version_id"):
            replacements[original[field]] = str(UUID(target[field]))
        config["agent"] = target
    for node_id, role in APPROVALS.items():
        nodes[node_id]["config"]["approvers"] = [people[role]]
    for node_id in PROMPT_NODES:
        config = nodes[node_id]["config"]
        config["code"] = (
            config["code"]
            .replace('        "provided_record": supplied,\n', "")
            .replace(
                "provided_record 是输入方提供的本步材料。",
                "brief 是本轮原始委托和出处。predecessors、实际文件和回执按本节点输入使用。"
                "独立委托以 brief 中提交的原文或已有策划稿为准，按给定工种分配。"
                "若已有稿列出需求和验收编号，保留编号及验收覆盖。"
                "需阻断的缺项限于已经约定的产品行为、验收或交接；"
                "原文未承诺的工程细节、目录、实机记录、正式投产不属于本次演练。"
                "按原文填写可验证的预期和来源，工程细节留待实施。",
            )
            .replace(
                "游戏创作通过百工坊 BeFancy 对话完成。",
                "本节点只处理产品文档及交接证据。",
            )
        )
    nodes[READ]["config"]["code"] = ENTRY_GUARD
    entry_schema = nodes[MANUAL]["config"]["input_schema"]
    entry_schema["properties"]["existing_prd"] = {
        "type": "object",
        "title": "本次送审的既有七块 PRD",
    }
    entry_schema["required"].append("existing_prd")
    nodes[AUTHOR_PROMPT]["config"]["code"] = AUTHOR_CHECK_PROMPT
    nodes[AUTHOR]["label"] = "游戏策划 · 核对既有七块 PRD 可送审"
    nodes[AUTHOR]["config"]["structured_output_schema"] = AUTHOR_CHECK_SCHEMA
    review_config = nodes[VERIFY_REVIEW]["config"]
    review_code, action = review_config["code"].rstrip().rsplit("\n", 1)
    if action != "run_action('review', args)":
        raise ValueError(
            "The pinned independent review validator has an unexpected entry point"
        )
    review_config["code"] = review_code + "\n" + REVIEW_FILE_PROVENANCE
    nodes[ENTRY_PACKET]["config"]["code"] = "args['packet']"
    nodes[OUTPUT]["label"] = "留存 04 交付和真实 05 子运行"
    graph["entry_node_id"] = MANUAL
    graph["nodes"] = [node for node in graph["nodes"] if node["id"] not in REMOVED]
    graph["edges"] = [
        edge
        for edge in graph["edges"]
        if not (
            edge["source_node_id"] in REMOVED
            or edge["target_node_id"] in REMOVED
            or (edge["source_node_id"], edge["target_node_id"]) == (FILES_READY, OUTPUT)
        )
    ]
    graph["bindings"] = [
        item
        for item in graph["bindings"]
        if not (
            item["target_node_id"] in REMOVED | {ENTRY_PACKET}
            or (
                item["target_node_id"] in APPROVALS
                and item["target_field"] == "approvers"
            )
        )
    ]
    for item in graph["bindings"]:
        source_value = item["source"]
        if source_value["kind"] == "literal":
            value = source_value["value"]
            if isinstance(value, str) and value in replacements:
                source_value["value"] = replacements[value]
            elif isinstance(value, dict) and value.get("agent_id") in replacements:
                source_value["value"] = {
                    key: replacements[original] for key, original in value.items()
                }

    namespace = UUID(project)
    read_and_hash_files(graph, namespace)
    source_evidence = str(uuid5(namespace, "f9-product-04/source-evidence"))
    (author_edge,) = (
        link
        for link in graph["edges"]
        if (link["source_node_id"], link["target_node_id"]) == (AUTHOR, VERIFY_DRAFT)
    )
    author_edge["target_node_id"] = source_evidence
    graph["edges"].append(edge(namespace, source_evidence, VERIFY_DRAFT))
    graph["nodes"].append(
        {
            "id": source_evidence,
            "definition_id": "code.python.simple",
            "definition_version": 1,
            "label": "核对 PRD 原文引用并按验收条款生成覆盖表",
            "config": {"code": SOURCE_EVIDENCE},
            "layout": {
                **nodes[AUTHOR]["layout"],
                "y": nodes[AUTHOR]["layout"]["y"] - 160,
            },
        }
    )
    (verify_binding,) = (
        item
        for item in graph["bindings"]
        if item["target_node_id"] == VERIFY_DRAFT
        and item["target_field"] == "args/draft"
    )
    verify_binding["source"] = ref(source_evidence, "result", "author_response")
    graph["bindings"].extend(
        [
            binding(source_evidence, "args/brief", ref(MANUAL, "payload", "brief")),
            binding(source_evidence, "args/response", ref(AUTHOR, "structured")),
            binding(
                source_evidence,
                "args/existing_prd",
                ref(MANUAL, "payload", "existing_prd"),
            ),
            binding(
                AUTHOR_PROMPT,
                "args/existing_prd",
                ref(MANUAL, "payload", "existing_prd"),
            ),
            binding(
                OUTPUT,
                "structured/source_quotes",
                ref(source_evidence, "result", "source_quotes"),
            ),
        ]
    )
    adapter = str(uuid5(namespace, "f9-product-04/handoff-adapter"))
    call = str(uuid5(namespace, "f9-product-04/call-05"))
    right = max(node["layout"]["x"] for node in graph["nodes"])
    graph["nodes"].extend(
        [
            {
                "id": adapter,
                "definition_id": "code.python.simple",
                "definition_version": 1,
                "label": "校验本项目签版和三方回执后准备 05",
                "config": {"code": adapter_code()},
                "layout": {"x": right, "y": 0},
            },
            {
                "id": call,
                "definition_id": "workflow.run",
                "definition_version": 1,
                "label": "进入现有 05 · 实施、复验与制作人确认",
                "config": {
                    "workflow_id": str(UUID(deployment["workflow_05"])),
                    "wait": False,
                },
                "layout": {"x": right + 280, "y": 0},
            },
        ]
    )
    nodes[OUTPUT]["layout"]["x"] = right + 560
    for start, end in (
        (VALIDATED_ENTRY, ENTRY_PACKET),
        (FILES_READY, adapter),
        (adapter, call),
        (call, OUTPUT),
    ):
        graph["edges"].append(edge(namespace, start, end))
    graph["bindings"].extend(
        [
            binding(ENTRY_PACKET, "args/packet", ref(VALIDATED_ENTRY, "result")),
            binding(READ, "args/project_id", literal(project)),
            binding(READ, "args/mode", literal("rehearsal")),
            binding(READ, "args/producer_user_id", literal(people["producer"])),
            binding(READ, "args/recipient_user_ids", literal(recipients)),
            binding(adapter, "args/packet", ref(FINALIZED, "result")),
            binding(adapter, "args/expected_project_id", literal(project)),
            binding(adapter, "args/expected_producer", literal(people["producer"])),
            binding(adapter, "args/expected_recipients", literal(recipients)),
            binding(adapter, "args/allow_rehearsal", literal(True)),
            binding(call, "input/brief", ref(adapter, "result", "brief")),
            binding(OUTPUT, "structured/implementation_run_id", ref(call, "run_id")),
            binding(
                OUTPUT, "structured/implementation_start_status", ref(call, "status")
            ),
        ]
    )
    return graph


def request(
    api: str,
    token: str,
    organization: str,
    path: str,
    method: str = "GET",
    body: dict | None = None,
) -> dict:
    http = Request(
        api.rstrip("/") + path,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "X-Organization-Id": organization,
            "Content-Type": "application/json",
        },
        data=json.dumps(body, ensure_ascii=False).encode()
        if body is not None
        else None,
    )
    try:
        with urlopen(http, timeout=25) as response:
            return json.load(response)
    except HTTPError as error:
        raise SystemExit(
            f"{method} {path} returned {error.code}: {error.read().decode()}"
        ) from None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("deployment", type=Path)
    parser.add_argument("--api", default="http://127.0.0.1:8000/api/v1")
    parser.add_argument("--resume-draft", type=UUID)
    parser.add_argument("--expected-pilot-version", type=UUID)
    args = parser.parse_args()
    config = json.loads(args.deployment.read_text(encoding="utf-8"))
    token = sys.stdin.read().strip()
    if not token:
        parser.error("an AgenticOS session token is required on stdin")

    def source(path: str) -> dict:
        return request(args.api, token, config["source_organization_id"], path)

    def target(path: str, method: str = "GET", body: dict | None = None) -> dict:
        return request(args.api, token, config["organization_id"], path, method, body)

    original = source(
        f"/workflows/{config['source_workflow_id']}/versions/{SOURCE_VERSION_ID}"
    )
    graph = build_graph(original["graph"], config)
    target("/projects/" + config["project_id"])
    downstream = target("/workflows/" + config["workflow_05"])
    if downstream["current_version_id"] != config["workflow_05_version_id"]:
        parser.error(
            "05's published version has changed; review its input contract before installing"
        )
    name = "04 f9-product → 05 · 快捷招募隔离验收"
    if args.resume_draft:
        draft = target(f"/workflows/{args.resume_draft}")
        expected = (
            str(args.expected_pilot_version) if args.expected_pilot_version else None
        )
        if draft["name"] != name or draft["current_version_id"] != expected:
            parser.error(
                "--resume-draft must refer to this pilot at the expected published version"
            )
    else:
        draft = target("/workflows", "POST", {"name": name, "visibility": "private"})
    path = f"/workflows/{draft['id']}"
    print(json.dumps({"workflow_id": draft["id"], "entry_node_id": MANUAL}), flush=True)
    draft = target(
        path + "/draft",
        "PATCH",
        {"expected_revision": draft["draft_revision"], "graph": graph},
    )
    published = target(
        path + "/publish",
        "POST",
        {
            "expected_revision": draft["draft_revision"],
            "note": "f9-product 04 v7 pinned, project and participants isolated, verified call to existing 05",
        },
    )
    project_path = "/projects/" + config["project_id"]
    target(
        project_path + "/resources",
        "POST",
        {
            "resources": [{"kind": "workflow", "resource_id": draft["id"]}],
        },
    )
    target(project_path + "/entrypoint", "PATCH", {"workflow_id": draft["id"]})
    print(
        json.dumps(
            {
                "workflow_id": draft["id"],
                "version_id": published["id"],
                "entry_node_id": MANUAL,
            }
        )
    )


if __name__ == "__main__":
    main()
