"""Keep emitted model schemas aligned with the actual authoring contracts."""

import copy
import json
import unittest

from adapters import agent_schema, prepare
from jsonschema import Draft202012Validator
from test_validators import examples


class AgentSchemaTest(unittest.TestCase):
    def test_real_drafts_fit_closed_node_schemas_with_no_undeclared_fields(self):
        for action, args, _ in examples():
            if action not in {"intake", "scope", "pack", "prd", "review"}:
                continue
            with self.subTest(action=action):
                schema = agent_schema(action)
                self.assertLess(len(json.dumps(schema, separators=(",", ":"))), 16384)
                Draft202012Validator.check_schema(schema)
                check = Draft202012Validator(schema)
                answer = {"draft": copy.deepcopy(args["draft"]), "blockers": [], "evidence_refs": []}
                check.validate(answer)
                extra = copy.deepcopy(answer)
                extra["draft"]["title"] = "An unexpected model field"
                self.assertFalse(check.is_valid(extra))
                self.assertFalse(check.is_valid({"draft": args["draft"]}))
                if action == "prd":
                    answer["draft"]["requirements"][0]["invented_field"] = "out of contract"
                    self.assertFalse(check.is_valid(answer))

    def test_reviewer_gets_the_pinned_identity_and_exact_document_before_it_runs(self):
        args = next(arguments for action, arguments, _ in examples() if action == "review")
        packet = args["packet"]
        author = packet["records"]["prd"]["agent"]
        reviewer = {"agent_id": args["agent_id"], "version_id": "published-reviewer-version"}
        bound = {
            "packet": packet,
            "reviewer": reviewer,
            "document_checksum": {k: args["document_" + k] for k in ("sha256", "file_id", "byte_size")},
            "preview_text": prepare("export", {"packet": packet})["documents"]["prd_md"],
        }
        context = json.loads(prepare("agent:review", bound)["prompt"].split("\n", 1)[1])
        self.assertEqual(context["assigned_reviewer"], reviewer)
        self.assertEqual(context["authored_prd"]["agent"], author)
        self.assertEqual(context["review_scope"], "document_and_contract_only")
        with self.assertRaisesRegex(ValueError, "pinned independent reviewer"):
            prepare("agent:review", bound | {"reviewer": dict(reviewer, agent_id=author["agent_id"])})
        with self.assertRaisesRegex(ValueError, "pinned independent reviewer"):
            prepare("agent:review", bound | {"reviewer": dict(reviewer, version_id="")})

    def test_handoff_audits_three_completed_real_receipts_and_signed_files(self):
        packet = next(args["packet"] for action, args, _ in examples() if action == "finish")
        artifact = packet["records"]["review"]["artifact"]
        args = {
            "packet": packet,
            "document_checksum": artifact,
            "preview_text": prepare("export", {"packet": packet})["documents"]["prd_md"],
        }
        context = json.loads(prepare("agent:handoff", args)["prompt"].split("\n", 1)[1])
        self.assertEqual(context["signed_prd"]["file"], artifact)
        self.assertEqual(context["signed_prd"]["producer_signature"], packet["records"]["signature"])
        draft = context["draft_template"]
        for row in draft["checks"]:
            delivery = context["deliveries"][row["team"]]
            self.assertEqual(delivery["receipt"]["approval"], packet["records"]["receipt_" + row["team"]]["approval"])
            self.assertEqual(delivery["work_order"], packet["orders"][row["team"]])
            self.assertEqual(row["source_file_id"], delivery["file"]["file_id"])
            self.assertEqual(row["verdict"], "")
            row["verdict"] = "pass"
        answer = {"draft": draft, "blockers": [], "evidence_refs": []}
        bound = {"packet": packet, "agent": answer, "agent_id": "coordinator", "agent_run_id": "actual-run"}
        Draft202012Validator(agent_schema("handoff")).validate(answer)
        checked = json.loads(prepare("verify_handoff_audit", bound)["audit_json"])
        self.assertEqual(checked["answer"], answer)
        self.assertEqual(checked["agent_run_id"], "actual-run")
        rows = draft["checks"]
        for bad in (
            [*rows[:2]],
            [*rows[:2], rows[0]],
            [*rows[:2], dict(rows[2], verdict="fail")],
            [*rows[:2], dict(rows[2], source_file_id=rows[0]["source_file_id"])],
            [*rows[:2], dict(rows[2], subject_sha256="0" * 64)],
            [*rows[:2], dict(rows[2], recipient_user_id="unknown")],
        ):
            with self.subTest(rows=bad), self.assertRaises(ValueError):
                prepare("verify_handoff_audit", bound | {"agent": dict(answer, draft=dict(draft, checks=bad))})
        with self.assertRaisesRegex(ValueError, "交接审计存在未解决问题"):
            prepare("verify_handoff_audit", bound | {"agent": dict(answer, blockers=["待补件"])})
        with self.assertRaisesRegex(ValueError, "version"):
            prepare("verify_handoff_audit", bound | {"agent": dict(answer, draft=dict(draft, version="older"))})
        with self.assertRaisesRegex(ValueError, "signed PRD bytes"):
            prepare("agent:handoff", args | {"preview_text": "wrong file"})

    def test_coordinator_must_return_per_team_checks_and_preserve_blockers(self):
        check = Draft202012Validator(agent_schema("orders"))
        answer = {
            "draft": {
                "checks": [{"team": "art", "recipient_user_id": "", "requirement_ids": [], "acceptance_ids": []}]
            },
            "blockers": ["Missing handoff source"],
            "evidence_refs": [],
        }
        check.validate(answer)
        answer["draft"]["checks"][0]["team"] = "unassigned"
        self.assertFalse(check.is_valid(answer))
