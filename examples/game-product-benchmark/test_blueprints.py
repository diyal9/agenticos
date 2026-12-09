"""Assert trust boundaries on the graphs before the server validates their full contracts."""

import unittest
from uuid import NAMESPACE_URL, UUID, uuid5

from blueprints import blueprints
from compiler import compile_blueprint


def fixture_deployment(blueprint: dict) -> dict:
    return {
        "workflow_id": str(uuid5(NAMESPACE_URL, blueprint["key"])),
        "workflows": {key: str(uuid5(NAMESPACE_URL, "workflow:" + key)) for key in ("01", "02", "03", "04", "main")},
        "agents": {
            key: {
                "id": str(uuid5(NAMESPACE_URL, key)),
                "current_version_id": str(uuid5(NAMESPACE_URL, "version:" + key)),
            }
            for key in ("producer-partner", "prd-author", "prd-reviewer", "handoff-coordinator")
        },
        "node_versions": {node["definition_id"]: 1 for node in blueprint["nodes"]},
    }


class BlueprintTest(unittest.TestCase):
    def test_all_compiled_steps_and_bindings_have_real_unique_identifiers(self) -> None:
        for blueprint in blueprints():
            graph = compile_blueprint(blueprint, fixture_deployment(blueprint))["graph"]
            nodes = graph["nodes"]
            ids = {node["id"] for node in nodes}
            self.assertEqual(len(ids), len(nodes))
            self.assertEqual(len({node["label"] for node in nodes}), len(nodes))
            for identifier in ids:
                UUID(identifier)
            self.assertIn(graph["entry_node_id"], ids)
            for edge in graph["edges"]:
                self.assertIn(edge["source_node_id"], ids)
                self.assertIn(edge["target_node_id"], ids)
            for binding in graph["bindings"]:
                self.assertIn(binding["target_node_id"], ids)
                if binding["source"]["kind"] == "node_output":
                    self.assertIn(binding["source"]["node_id"], ids)
            for node in nodes:
                if node["definition_id"] == "code.python.simple":
                    self.assertLessEqual(len(node["config"]["code"]), 50_000)

    def test_signed_actions_bind_identity_and_time_from_the_approval_output(self) -> None:
        signed_actions = {
            "intake",
            "scope",
            "play",
            "material_vote",
            "feel_vote",
            "signature",
            "prd_entry",
            "receipt_art",
            "receipt_server",
            "receipt_client",
        }
        for blueprint in blueprints():
            for node in blueprint["nodes"]:
                action = node["config"].get("code", {})
                if not isinstance(action, dict) or action.get("$validator") not in signed_actions:
                    continue
                bindings = {
                    binding["field"]: binding for binding in blueprint["bindings"] if binding["target"] == node["key"]
                }
                actor, stamp = bindings["args/actor_id"], bindings["args/decided_at"]
                self.assertEqual(actor["path"], ["decided_by_user_id"])
                self.assertEqual(stamp["path"], ["decided_at"])
                self.assertEqual(actor["source"], stamp["source"])
                self.assertEqual(actor["port"], "approved")
                source = next(n for n in blueprint["nodes"] if n["key"] == actor["source"])
                self.assertEqual(source["definition_id"], "human.approval")

    def test_three_receipts_are_three_independently_addressed_steps(self) -> None:
        flow = next(b for b in blueprints() if b["key"] == "04")
        for role in ("art", "server", "client"):
            key = "receipt_" + role + "_confirm"
            approval = next(node for node in flow["nodes"] if node["key"] == key)
            self.assertEqual(approval["definition_id"], "human.approval")
            self.assertTrue(any(b["target"] == key and b["field"] == "approvers" for b in flow["bindings"]))

    def test_play_uses_a_native_checksum_of_the_actual_candidate_file(self) -> None:
        flow = next(b for b in blueprints() if b["key"] == "02")
        checks = {binding["field"]: binding for binding in flow["bindings"] if binding["target"] == "play"}
        for field in ("sha256", "byte_size", "file_id"):
            self.assertEqual(checks["args/artifact_" + field]["source"], "checksum")
        checksum = next(n for n in flow["nodes"] if n["key"] == "checksum")
        self.assertEqual(checksum["definition_id"], "file.checksum")

    def test_handoff_audit_runs_after_all_receipts_and_before_final_export(self):
        graph = next(b for b in blueprints() if b["key"] == "04")
        outgoing = {(edge[0], edge[2]) for edge in graph["edges"]}
        for edge in (
            ("signature", "orders"),
            ("receipt_client", "handoff_prompt"),
            ("handoff_prompt", "handoff"),
            ("handoff", "handoff_checked"),
            ("handoff_checked", "handoff_file"),
            ("handoff_file", "finish"),
        ):
            self.assertIn(edge, outgoing)
        bindings = {(b["target"], b["field"]): b.get("source") for b in graph["bindings"]}
        self.assertEqual(bindings["handoff_prompt", "args/packet"], "receipt_client")
        self.assertEqual(bindings["handoff_checked", "args/agent_run_id"], "handoff")
        self.assertEqual(bindings["handoff_file", "text"], "handoff_checked")
        self.assertIn("handoff_file", {b.get("source") for b in graph["bindings"] if b["target"] == "collect"})

    def test_main_has_only_a_new_round_entry_and_records_all_child_runs(self) -> None:
        flow = next(b for b in blueprints() if b["key"] == "main")
        self.assertEqual(len(flow["nodes"]), 6)
        entry = flow["nodes"][0]
        self.assertNotIn("packet", entry["config"]["input_schema"]["properties"])
        self.assertEqual(len([n for n in flow["nodes"] if n["definition_id"] == "workflow.run"]), 4)
        for phase in ("01", "02", "03", "04"):
            self.assertTrue(
                any(
                    b["field"] == "structured/stage_" + phase + "_run_id" and b["source"] == "phase_" + phase
                    for b in flow["bindings"]
                )
            )


if __name__ == "__main__":
    unittest.main()
