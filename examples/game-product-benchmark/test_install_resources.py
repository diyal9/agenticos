"""Installation receipts must identify the resources and the spec actually tested."""

import copy
import io
import json
import unittest
from argparse import Namespace
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from tools.install_resources import install


class InstallResourcesTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.options = Namespace(
            receipt=Path(temp.name) / "resources.json",
            organization="test-org",
            model_profile="test-model",
            publish=True,
        )
        self.items = {}
        self.versions = {}
        self.runs = 0
        self.writes = []
        self.client = Mock(organization_id=self.options.organization)
        self.client.listing.side_effect = lambda path: [
            {"id": obj["id"], "name": obj["name"]} for key, obj in self.items.items() if key.startswith(path + "/")
        ]
        self.client.call.side_effect = self.api
        self.install()
        self.writes.clear()

    def api(self, method, path, body=None):
        if method == "GET":
            if path in self.versions:
                return copy.deepcopy(self.versions[path])
            return copy.deepcopy(self.items[path])
        self.writes.append((method, path))
        if path.count("/") == 1:
            item_id = str(len(self.items) + 1)
            obj = copy.deepcopy(body)
            if path == "/context":
                obj["enabled"] = True
            if path == "/skills":
                obj["resources"] = []
            if path == "/agents":
                obj["draft_spec"] = obj.pop("spec")
                obj.update(name=obj["draft_spec"]["name"], current_version_id=None)
            obj.update(id=item_id, organization_id=self.options.organization)
            self.items[path + "/" + item_id] = obj
            return copy.deepcopy(obj)
        agent_path, action = path.rsplit("/", 1)
        agent = self.items[agent_path]
        if action == "validate":
            return {"status": "validated"}
        if action == "run":
            self.runs += 1
            return {
                "status": "completed",
                "run_id": str(self.runs),
                "structured": {"draft": {}, "blockers": ["Missing evidence"], "evidence_refs": []},
            }
        if action == "publish":
            agent["current_version_id"] = "first"
            self.versions[agent_path + "/versions/first"] = {"spec": copy.deepcopy(agent["draft_spec"])}
            return {"id": "first"}
        raise AssertionError(f"Unexpected request: {path}")

    def install(self):
        with redirect_stdout(io.StringIO()):
            install(self.client, self.options)

    def test_unrecorded_name_conflicts_before_any_writes(self):
        receipt = self.options.receipt.read_text(encoding="utf8")
        for bucket in ("context", "skills", "agents"):
            with self.subTest(bucket=bucket):
                partial = json.loads(receipt)
                partial[bucket].pop(next(iter(partial[bucket])))
                self.options.receipt.write_text(json.dumps(partial), encoding="utf8")
                with self.assertRaisesRegex(RuntimeError, "conflicts with the installation receipt"):
                    self.install()
                self.assertEqual(self.writes, [])

    def test_changed_bound_resources_are_refused_in_preflight(self):
        receipt = json.loads(self.options.receipt.read_bytes())
        ctx = self.items["/context/" + next(iter(receipt["context"].values()))]
        skill = self.items["/skills/" + next(iter(receipt["skills"].values()))]
        role_path = "/agents/" + receipt["agents"]["producer-partner"]["id"]
        role = self.items[role_path]["draft_spec"]
        published = self.versions[role_path + "/versions/first"]["spec"]
        for item, field, replacement in [
            (ctx, "content", "changed"),
            (ctx, "organization_id", "another-org"),
            (skill, "manifest_metadata", {}),
            (skill, "content", "changed"),
            (skill, "resources", [{"id": "attached-tool"}]),
            (role, "mcp_servers", [{"server": "added"}]),
            (role, "output_schema", {}),
            (published, "max_steps", 99),
        ]:
            with self.subTest(field=field):
                original = item[field]
                item[field] = replacement
                with self.assertRaises(RuntimeError):
                    self.install()
                self.assertEqual(self.writes, [])
                item[field] = original

    def test_legacy_or_wrong_fingerprint_runs_again_only_for_affected_roles(self):
        receipt = json.loads(self.options.receipt.read_bytes())
        receipt["agents"]["producer-partner"].pop("tested_spec_sha256")
        receipt["agents"]["prd-author"]["tested_spec_sha256"] = "stale"
        self.options.receipt.write_text(json.dumps(receipt), encoding="utf8")
        self.install()
        updated = json.loads(self.options.receipt.read_bytes())
        self.assertEqual(self.runs, 6)
        for key in ("producer-partner", "prd-author"):
            result = updated["agents"][key]
            self.assertNotEqual(result["draft_test"]["run_id"], receipt["agents"][key]["draft_test"]["run_id"])
            self.assertEqual(len(result["tested_spec_sha256"]), 64)
        self.install()
        self.assertEqual(self.runs, 6)
        self.assertFalse(any(p.endswith("/publish") for _, p in self.writes))

    def test_change_during_check_does_not_record_success(self):
        receipt = json.loads(self.options.receipt.read_bytes())
        record = receipt["agents"]["producer-partner"]
        record.pop("tested_spec_sha256")
        previous = json.dumps(receipt)
        self.options.receipt.write_text(previous, encoding="utf8")
        path = "/agents/" + record["id"]

        def intervening_edit(method, request_path, body=None):
            response = self.api(method, request_path, body)
            if request_path == path + "/run":
                self.items[path]["draft_spec"]["context_ids"] = []
            return response

        self.client.call.side_effect = intervening_edit
        with self.assertRaisesRegex(RuntimeError, "complete draft spec"):
            self.install()
        self.assertEqual(self.options.receipt.read_text(encoding="utf8"), previous)
