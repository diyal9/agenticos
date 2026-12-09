"""Regression tests for the 04 file-checksum compatibility path."""

from hashlib import sha256
from uuid import UUID

import pytest

from install import (
    ENTRY_GUARD,
    FILE_FINGERPRINT,
    REVIEW_FILE_PROVENANCE,
    SOURCE_EVIDENCE,
    binding,
    edge,
    read_and_hash_files,
    ref,
)


def test_entry_guard_preserves_original_line_numbers_and_is_project_bound() -> None:
    guard, result = ENTRY_GUARD.rstrip().rsplit("\n", 1)
    scope = {
        "project_id": "pilot",
        "mode": "rehearsal",
        "producer_user_id": "producer",
        "recipient_user_ids": {"art": "art", "server": "server", "client": "client"},
    }
    payload = {**scope, "brief": "开工\n\n内容", "existing_prd": {"version": "v1"}}
    session = {"args": {**scope, "payload": payload}}
    exec(guard, session)
    packet = eval(result, session)
    assert packet["brief"] == "brief.md#L1 开工\nbrief.md#L3 内容"
    assert "existing_prd" not in packet
    payload["project_id"] = "different-project"
    with pytest.raises(ValueError, match="PILOT_SCOPE_MISMATCH"):
        exec(guard, session)


def test_checksum_reads_the_stored_file_and_preserves_downstream_bindings() -> None:
    namespace = UUID(int=1)
    file = {"definition_id": "convert.text_to_file", "id": "file"}
    checksum = {
        "definition_id": "file.checksum",
        "id": "sum",
        "label": "checksum",
        "layout": {"x": 0, "y": 0},
    }
    graph = {
        "nodes": [file, checksum],
        "edges": [edge(namespace, "file", "sum"), edge(namespace, "sum", "review")],
        "bindings": [
            binding("sum", "file", ref("file", "file")),
            binding("review", "args/checksum", ref("sum")),
            binding("review", "args/hash", ref("sum", "sha256")),
        ],
    }

    read_and_hash_files(graph, namespace)

    reader = graph["nodes"][-1]
    assert reader["definition_id"] == "file.read"
    assert checksum["definition_id"] == "code.python.simple"
    assert [(e["source_node_id"], e["target_node_id"]) for e in graph["edges"]] == [
        ("file", reader["id"]),
        ("sum", "review"),
        (reader["id"], "sum"),
    ]
    assert binding(reader["id"], "file", ref("file", "file")) in graph["bindings"]
    assert binding("sum", "args/text", ref(reader["id"], "text")) in graph["bindings"]
    assert binding("review", "args/checksum", ref("sum", "result")) in graph["bindings"]
    assert (
        binding("review", "args/hash", ref("sum", "result", "sha256"))
        in graph["bindings"]
    )


def test_utf8_checksum_uses_byte_count_and_refuses_a_lossy_roundtrip() -> None:
    checks, result = FILE_FINGERPRINT.rstrip().rsplit("\n", 1)
    text = "本版签认\n"
    raw = text.encode()
    file = {"file_id": "actual-file", "byte_size": len(raw)}
    session = {"args": {"file": file, "text": text}}
    exec(checks, session)
    assert eval(result, session) == {
        "sha256": sha256(raw).hexdigest(),
        "file_id": file["file_id"],
        "byte_size": len(raw),
    }
    file["byte_size"] -= 1
    with pytest.raises(ValueError, match="FILE_BYTES_MISMATCH"):
        exec(checks, session)


def test_review_summary_points_to_actual_file_and_keeps_model_findings() -> None:
    draft = {"checks": [{"verdict": "fail", "source": "brief.md#L4"}]}
    args = {
        "draft": {
            "draft": draft,
            "blockers": ["Missing case"],
            "evidence_refs": ["brief.md"],
        },
        "document_file_id": "stored-file",
        "document_sha256": "a" * 64,
    }
    body, action = REVIEW_FILE_PROVENANCE.rstrip().rsplit("\n", 1)
    assert action == "run_action('review', args)"
    exec(body, {"args": args, "json_value": lambda value: value})
    assert args["draft"] == {
        "draft": draft,
        "blockers": ["Missing case"],
        "evidence_refs": ["workflow-file/stored-file#sha256-" + "a" * 64],
    }


def test_prd_evidence_retrieves_original_lines_and_refuses_unknown_anchors() -> None:
    checks, result = SOURCE_EVIDENCE.rstrip().rsplit("\n", 1)
    requirement = {"id": "R1", "sources": ["brief.md#L3"], "acceptance_ids": ["extra"]}
    case = {"id": "T1", "covers": ["R1"], "evidence": "brief.md#L3", "then": "一扣一增"}
    draft = {
        "sections": {"scope": {"source": "brief.md#L1 brief.md#L3"}},
        "requirements": [requirement],
        "acceptance": [case],
    }
    session = {
        "args": {
            "response": {"accepted": True, "blockers": []},
            "brief": "委托原文\n\n一扣一增",
            "existing_prd": draft,
        }
    }
    exec(checks, session)
    verified = eval(result, session)
    assert verified["source_quotes"] == {
        "brief.md#L1": "委托原文",
        "brief.md#L3": "一扣一增",
    }
    assert verified["author_response"]["draft"]["requirements"][0][
        "acceptance_ids"
    ] == ["T1"]
    assert verified["author_response"]["draft"]["acceptance"][0]["then"] == "一扣一增"
    case["covers"] = ["unknown"]
    with pytest.raises(ValueError, match="PRD_COVERAGE_INVALID"):
        exec(checks, session)
    case["covers"] = ["R1"]
    requirement["sources"] = ["brief.md#L2"]
    with pytest.raises(ValueError, match="PRD_SOURCE_NOT_FOUND"):
        exec(checks, session)
