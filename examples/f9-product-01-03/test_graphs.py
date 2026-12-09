"""Focused checks for the project-bound product workflow graphs."""

import importlib.util
import json
from pathlib import Path
import unittest
from uuid import uuid4


SPEC = importlib.util.spec_from_file_location("f9_product_graphs", Path(__file__).with_name("graphs.py"))
assert SPEC and SPEC.loader
graphs_module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(graphs_module)


def uid() -> str:
    return str(uuid4())


def deployment() -> dict:
    return {
        "project_id": uid(),
        "mode": "rehearsal",
        "version": "v1",
        "round_id": "round-1",
        "supersedes_run_id": None,
        "producer_user_id": uid(),
        "recipient_user_ids": {role: uid() for role in ("art", "server", "client")},
        "qa_user_id": uid(),
        "agents": {"producer-partner": {"id": uid(), "current_version_id": uid()}},
        "workflows": {phase: uid() for phase in ("01", "02", "03", "04", "main")},
    }


NODE_VERSIONS = {
    name: 1
    for name in (
        "trigger.workflow_call",
        "trigger.manual",
        "code.python.simple",
        "agent.run",
        "human.approval",
        "error.raise",
        "convert.text_to_file",
        "core.output",
        "workflow.run",
        "workflow.verify_handoff",
        "file.read",
    )
} | {"workbench.prototype": 2}


class ProductGraphsTest(unittest.TestCase):
    def test_production_requires_a_native_assignment_before_04(self) -> None:
        config = deployment() | {"mode": "production"}
        graphs = graphs_module.build_graphs(config, NODE_VERSIONS)
        main = graphs["main"]
        by_label = {node["label"]: node for node in main["nodes"]}
        gate = by_label["制作人指定开工接收任务"]["id"]
        proof = by_label["核验制作人开工委托原话"]["id"]
        calls = {node["config"]["workflow_id"]: node["id"] for node in main["nodes"]
                 if node["definition_id"] == "workflow.run"}
        self.assertEqual(set(calls), {config["workflows"][key] for key in ("01", "02", "03", "04")})
        self.assertTrue(any(
            edge["source_node_id"] == gate and edge["source_port"] == "approved"
            and edge["target_node_id"] == proof for edge in main["edges"]
        ))
        self.assertTrue(any(
            edge["source_node_id"] == proof and edge["target_node_id"] == calls[config["workflows"]["04"]]
            for edge in main["edges"]
        ))
        self.assertNotIn("implementation_run_id", json.dumps(main))
        self.assertIn("CHOICE_ANSWER_NOT_IN_PRODUCER_SOURCE", json.dumps(graphs["02"]))
        self.assertTrue(any(
            "provided_record 是可选的补充原始资料" in node["config"].get("code", "")
            for node in graphs["03"]["nodes"]
        ))

        actor = config["producer_user_id"]
        args = {"producer": actor, "packet": {"step": "feel_vote"}, "decision": {
            "decision": "approved", "decided_by_user_id": actor, "decided_at": "2026-12-09T12:00:00Z",
            "note": "",
        }}
        with self.assertRaisesRegex(ValueError, "KICKOFF_ASSIGNMENT_REQUIRED"):
            exec(graphs_module.KICKOFF_GATE, {"args": args})
        args["decision"]["note"] = "小球对决 v1，请按本版锁包开工。"
        exec(graphs_module.KICKOFF_GATE, {"args": args})

    def test_material_votes_use_actual_preview_file_fingerprints(self) -> None:
        graph = graphs_module.build_graphs(deployment(), NODE_VERSIONS)["03"]
        labels = {node["label"]: node["id"] for node in graph["nodes"]}
        frozen = labels["按实际三份送审文件冻结材料指纹"]
        material = labels["核验材料票真实身份与冻结指纹"]
        bound = {(b["target_node_id"], b["target_field"]): b["source"] for b in graph["bindings"]}
        self.assertEqual(bound[(material, "args/packet")]["node_id"], frozen)
        for index in range(3):
            self.assertIn((frozen, f"args/file{index}"), bound)
            self.assertIn((frozen, f"args/text{index}"), bound)

        import hashlib

        from test_validators import root, sample

        validator = {}
        exec(graphs_module._sources()[0], validator)
        run_action = validator["run_action"]
        packet = root()
        intake_args = sample("intake", packet)
        for label, row in intake_args["draft"]["five"].items():
            row["source"] = "input/brief#" + label
        packet["brief"] = "\n".join(
            row["quote"] for row in intake_args["draft"]["five"].values()
        )
        for action in ("intake", "scope"):
            packet = run_action(action, intake_args if action == "intake" else sample(action, packet))
        play = sample("play", packet)
        manifest = play["draft"]["manifest"]
        manifest["workbench_task_ref"] = manifest.pop("befancy_conversation_url")
        manifest["entry_url"] = "/game-playtest?project=example"
        play["manifest_text"] = json.dumps(manifest, indent=2)
        sha = hashlib.sha256(play["manifest_text"].encode()).hexdigest()
        play["manifest_sha256"] = sha
        play["manifest_byte_size"] = len(play["manifest_text"].encode())
        play["draft"]["manifest_sha256"] = sha
        play["draft"]["qa"]["manifest_sha256"] = sha
        play["draft"]["feedback"]["manifest_sha256"] = sha
        packet = run_action("play", play)
        packet = run_action("pack", sample("pack", packet))
        original = json.loads(json.dumps(packet))
        args = {"packet": packet}
        for index in range(3):
            body = f"file-{index}".encode()
            args[f"file{index}"] = {"file_id": uid(), "byte_size": len(body)}
            args[f"text{index}"] = body.decode()
        namespace = {"args": args}
        exec(graphs_module.PACK_FILE_PROOF, namespace)
        frozen_packet = namespace["packet"]
        self.assertEqual(packet, original)
        self.assertEqual(frozen_packet["records"]["pack"]["material_files"]["structure"]["sha256"], hashlib.sha256(b"file-0").hexdigest())
        validator["check_packet"](frozen_packet)
        first = run_action("material_vote", sample("material_vote", frozen_packet))
        second = run_action("feel_vote", sample("feel_vote", first))
        validator["check_packet"](second)
        self.assertEqual(second["records"]["material_vote"]["data"]["subject_sha256"], frozen_packet["hashes"]["pack"])
        self.assertEqual(second["records"]["feel_vote"]["data"]["subject_sha256"], frozen_packet["hashes"]["pack"])

    def test_vote_rejections_preserve_distinct_recovery_paths(self) -> None:
        graph = graphs_module.build_graphs(deployment(), NODE_VERSIONS)["03"]
        nodes = {node["label"]: node for node in graph["nodes"]}
        materials = nodes["本轮退回 · 制作人本人 · 材料是否覆盖已玩范围"]
        feel = nodes["本轮退回 · 制作人本人 · 本版手感是否认可"]
        self.assertEqual(materials["config"]["code"], "MATERIALS_RETURNED")
        self.assertIn("修订结构框图", materials["config"]["message"])
        self.assertEqual(feel["config"]["code"], "FEEL_RETURNED")
        self.assertIn("回到 02", feel["config"]["message"])

    def test_five_slots_reject_fabricated_quote_and_unlocated_video(self) -> None:
        from test_validators import root, sample

        validator = {}
        exec(graphs_module._sources()[0], validator)
        packet = root()
        intake = sample("intake", packet)
        with self.assertRaisesRegex(ValueError, "FIVE_QUOTE_NOT_IN_ORIGINAL"):
            validator["run_action"]("intake", intake)
        packet["brief"] = "\n".join(row["quote"] for row in intake["draft"]["five"].values())
        for label, row in intake["draft"]["five"].items():
            row["source"] = "input/brief#" + label
        intake["draft"]["five"]["reference_image"]["quote"] += " sample.mp4"
        packet["brief"] = "\n".join(row["quote"] for row in intake["draft"]["five"].values())
        with self.assertRaisesRegex(ValueError, "VIDEO_REFERENCE_NEEDS_TIME_OR_PENDING"):
            validator["run_action"]("intake", intake)

    def test_five_slots_reject_reused_quote_and_video_without_review_marker(self) -> None:
        from test_validators import root, sample

        namespace = {}
        exec(graphs_module._sources()[0], namespace)
        packet = root()
        intake = sample("intake", packet)
        rows = intake["draft"]["five"]
        for label, row in rows.items():
            row["source"] = "input/brief#" + label
        packet["brief"] = "\n".join(row["quote"] for row in rows.values())
        rows["structure"]["quote"] = rows["direction"]["quote"]
        with self.assertRaisesRegex(ValueError, "FIVE_QUOTE_REUSED"):
            namespace["run_action"]("intake", intake)
        rows["structure"]["quote"] = "structure quote"
        packet["brief"] += "\nstructure quote\n参考视频 https://example.com/demo.webm"
        with self.assertRaisesRegex(ValueError, "VIDEO_REFERENCE_NEEDS_TIME_OR_PENDING"):
            namespace["run_action"]("intake", intake)

    def test_parent_calls_all_stages_and_children_have_no_manual_entry(self) -> None:
        target = deployment()
        graphs = graphs_module.build_graphs(target, NODE_VERSIONS)
        parent = graphs["main"]
        calls = [n for n in parent["nodes"] if n["definition_id"] == "workflow.run"]
        self.assertEqual([n["config"]["workflow_id"] for n in calls], [target["workflows"][phase] for phase in ("01", "02", "03", "04")])
        self.assertEqual(len({n["id"] for n in calls}), 4)
        self.assertEqual([n["definition_id"] for n in parent["nodes"] if n["id"] == parent["entry_node_id"]], ["trigger.manual"])
        manual = next(node for node in parent["nodes"] if node["id"] == parent["entry_node_id"])
        self.assertEqual(manual["config"]["input_schema"]["properties"]["reference"]["type"], "string")
        for phase in ("01", "02", "03"):
            graph = graphs[phase]
            self.assertEqual([n["definition_id"] for n in graph["nodes"] if n["id"] == graph["entry_node_id"]], ["trigger.workflow_call"])
            self.assertIn("workflow.verify_handoff", {n["definition_id"] for n in graph["nodes"]})
        self.assertNotIn("BeFancy", json.dumps(graphs, ensure_ascii=False))

    def test_first_child_verifies_unmodified_parent_input(self) -> None:
        target = deployment()
        graphs = graphs_module.build_graphs(target, NODE_VERSIONS)
        parent = graphs["main"]
        first = next(node for node in parent["nodes"] if node["label"] == "01 · 产品阶段")
        binding = next(item for item in parent["bindings"] if item["target_node_id"] == first["id"] and item["target_field"] == "input/packet")
        self.assertEqual(binding["source"]["node_id"], parent["entry_node_id"])
        self.assertEqual(binding["source"]["field_path"], ["payload"])
        child = graphs["01"]
        verifier = next(node for node in child["nodes"] if node["definition_id"] == "workflow.verify_handoff")
        self.assertEqual(verifier["config"]["caller_workflow_id"], target["workflows"]["main"])
        self.assertIsNone(verifier["config"]["predecessor_workflow_id"])
        enriched = next(node for node in child["nodes"] if node["label"] == "核对项目原始输入并绑定本轮具名范围")
        self.assertTrue(any(item["target_node_id"] == enriched["id"] and item["target_field"] == "args/payload" for item in child["bindings"]))

    def test_workbench_file_and_two_approvals_feed_signed_play(self) -> None:
        graph = graphs_module.build_graphs(deployment(), NODE_VERSIONS)["02"]
        nodes = {node["id"]: node for node in graph["nodes"]}
        by_label = {node["label"]: node for node in graph["nodes"]}
        candidate = by_label["Workbench · 生成同版可玩候选"]
        self.assertEqual(candidate["definition_version"], 2)
        self.assertEqual(by_label["读取本次 Workbench 候选原件"]["definition_id"], "file.read")
        approvals = {node["label"] for node in graph["nodes"] if node["definition_id"] == "human.approval"}
        self.assertIn("游戏 QA · 同版整局复验", approvals)
        self.assertIn("制作人 · 本版试玩反馈确认", approvals)
        self.assertTrue(any(item["target_node_id"] == by_label["核验同版整局、候选原件与反馈"]["id"] and item["target_field"] == "args/artifact_sha256" for item in graph["bindings"]))
        self.assertTrue(any(item["target_node_id"] == by_label["核验同版整局、候选原件与反馈"]["id"] and item["target_field"] == "args/qa_actual" for item in graph["bindings"]))
        self.assertIn("PLAY_QA_RECEIPT_CHANGED", by_label["核验同版整局、候选原件与反馈"]["config"]["code"])
        self.assertTrue(all(edge["source_node_id"] in nodes and edge["target_node_id"] in nodes for edge in graph["edges"]))

    def test_candidate_hash_rejects_wrong_bytes(self) -> None:
        code = graphs_module.CANDIDATE_DIGEST
        text = "<html>playable</html>"
        import hashlib

        file = {"file_id": uid(), "byte_size": len(text.encode())}
        candidate = {"sha256": hashlib.sha256(text.encode()).hexdigest()}
        exec(code, {"args": {"file": file, "candidate": candidate, "text": text}})
        with self.assertRaisesRegex(ValueError, "CANDIDATE_SHA_MISMATCH"):
            exec(code, {"args": {"file": file, "candidate": {"sha256": "0" * 64}, "text": text}})

    def test_qa_rejects_missing_case_and_wrong_fingerprint(self) -> None:
        qa_user = uid()
        sha = "a" * 64
        manifest = {"build_id": "candidate-a", "artifact_sha256": sha}
        packet = {"records": {"intake": {"data": {"acceptance": [{"id": "T1"}, {"id": "T2"}]}}}}
        qa = {
            "build_id": "candidate-a",
            "manifest_sha256": "b" * 64,
            "steps": {key: {"text": "观察", "source": "qa/run#step"} for key in ("enter", "act", "advance", "settle", "restart")},
            "source": "qa/run#report",
            "case_results": [
                {"id": key, "observed": "实际通过", "source": "qa/run#" + key, "verdict": "pass"}
                for key in ("T1", "T2")
            ],
        }
        args = {
            "final": json.dumps({"candidate_sha256": sha, "qa": qa}),
            "manifest": manifest,
            "packet": packet,
            "decision": "approved",
            "actor_id": qa_user,
            "qa_user_id": qa_user,
            "decided_at": "2026-12-09T10:00:00+08:00",
            "note": "已复验",
            "manifest_sha256": "b" * 64,
        }
        exec(graphs_module.QA_CHECK, {"args": args})
        qa["case_results"].pop()
        args["final"] = json.dumps({"candidate_sha256": sha, "qa": qa})
        with self.assertRaisesRegex(ValueError, "QA_ACCEPTANCE_INCOMPLETE"):
            exec(graphs_module.QA_CHECK, {"args": args})
        qa["case_results"].append({"id": "T2", "observed": "实际通过", "source": "qa/run#T2", "verdict": "pass"})
        args["final"] = json.dumps({"candidate_sha256": "0" * 64, "qa": qa})
        with self.assertRaisesRegex(ValueError, "QA_CANDIDATE_MISMATCH"):
            exec(graphs_module.QA_CHECK, {"args": args})

    def test_playtest_proposal_cites_same_candidate(self) -> None:
        entry_url = "/game-playtest?version=" + "a" * 64
        args = {
            "manifest": {"build_id": "candidate-a", "artifact_sha256": "a" * 64, "entry_url": entry_url},
            "manifest_sha256": "b" * 64,
            "qa": {"qa": {}},
        }
        context = {"args": args}
        exec(graphs_module.PLAY_PROPOSAL, context)
        refs = context["proposal"]["evidence_refs"]
        self.assertEqual(refs, ["project/playtest#" + "a" * 64])
        validator = {}
        exec(graphs_module._sources()[0], validator)
        validator["evidence_list"](refs, "Test evidence refs")

    def test_producer_cannot_edit_native_qa_receipt(self) -> None:
        qa_receipt = {"qa": {"case_results": [{"id": "T1", "verdict": "pass"}]}, "actor_id": uid(), "decided_at": "2026-12-09T10:00:00+08:00", "note": "已复验"}
        original = {"manifest": {"artifact_sha256": "a" * 64}, "qa": qa_receipt["qa"]}
        args = {"qa_actual": qa_receipt, "real_artifact_sha256": "a" * 64, "draft": json.dumps({"draft": original, "blockers": [], "evidence_refs": []})}

        def finalize(values: dict) -> dict:
            context = {
                "args": dict(values),
                "json_value": lambda item: json.loads(item) if isinstance(item, str) else item,
                "run_action": lambda action, remaining: {"records": {"play": {"data": original}}, "hashes": {"scope": "scope-sha"}},
                "seal": lambda action, record, previous: "sealed-play-sha",
            }
            exec(graphs_module.PLAY_FINALIZE, context)
            return context["result"]

        result = finalize(args)
        self.assertEqual(result["records"]["play"]["qa_approval"]["actor_id"], qa_receipt["actor_id"])
        self.assertEqual(result["hashes"]["play"], "sealed-play-sha")
        changed = {"manifest": original["manifest"], "qa": {"case_results": [{"id": "T1", "verdict": "fail"}]}}
        args["draft"] = json.dumps({"draft": changed, "blockers": [], "evidence_refs": []})
        with self.assertRaisesRegex(ValueError, "PLAY_QA_RECEIPT_CHANGED"):
            finalize(args)


if __name__ == "__main__":
    unittest.main()
