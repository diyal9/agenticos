"""Keep emitted model schemas aligned with the actual authoring contracts."""

import copy
import json
import unittest

from adapters import agent_schema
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
