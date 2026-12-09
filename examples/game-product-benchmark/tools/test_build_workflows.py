"""Refuse installation reuse after external edits or publication changes."""

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import build_workflows
from build_workflows import graph_digest, verify_receipt


class ReceiptTest(unittest.TestCase):
    def test_unchanged_remote_matches_recorded_install(self) -> None:
        graph = {"nodes": []}
        verify_receipt(
            {"draft_revision": 3, "current_version_id": "v1", "draft_graph": graph},
            {"draft_revision": 3, "candidate_publication": {"id": "v1"}, "native_graph_sha256": graph_digest(graph)},
            "01",
        )

    def test_external_changes_are_not_reused_or_overwritten(self) -> None:
        prior = {
            "draft_revision": 3,
            "candidate_publication": {"id": "v1"},
            "native_graph_sha256": graph_digest({"nodes": []}),
        }
        for override in ({"draft_revision": 4}, {"current_version_id": "v2"}, {"draft_graph": {"nodes": ["changed"]}}):
            remote = {"draft_revision": 3, "current_version_id": "v1", "draft_graph": {"nodes": []}} | override
            with self.subTest(override=override), self.assertRaises(RuntimeError):
                verify_receipt(remote, prior, "01")

    def test_concurrent_edit_during_compile_preserves_baseline_and_blocks_retry(self) -> None:
        builder_graph = {"nodes": []}
        builder = {"current_version_id": "builder-v1", "draft_revision": 2, "draft_graph": builder_graph}
        remote = {"current_version_id": "main-v1", "draft_revision": 3, "draft_graph": {"nodes": ["previous"]}}
        baseline = {
            "run_id": "last-success",
            "installed": True,
            "source_digest": "old-source",
            "draft_revision": 3,
            "native_graph_sha256": graph_digest(remote["draft_graph"]),
        }
        compiled = b'{"nodes":["new-build"]}'
        patch_revisions = []

        def api(method: str, path: str, body: dict | None = None) -> dict:
            if method == "GET" and path == "/workflows/node-catalog":
                return {"items": []}
            if method == "GET" and path == "/workflows/builder":
                return builder.copy()
            if method == "GET" and path == "/workflows/builder/check":
                return {"graph_valid": True}
            if method == "GET" and path == "/workflows/main":
                return remote.copy()
            if method == "GET" and path == "/workflow-runs/new-run":
                # The editor saves after compilation starts and before the installer sends its write.
                remote.update(draft_revision=4, draft_graph={"nodes": ["editor-change"]})
                return {
                    "status": "succeeded",
                    "output": {
                        "artifacts": [{"file_id": "built-file"}],
                        "structured": {"graph_sha256": hashlib.sha256(compiled).hexdigest()},
                    },
                }
            if method == "PATCH" and path == "/workflows/main/draft":
                self.assertIsNotNone(body)
                requested = body["expected_revision"]
                patch_revisions.append(requested)
                if requested != remote["draft_revision"]:
                    raise RuntimeError("409 draft revision conflict")
                self.fail("An installer must not overwrite the intervening editor save")
            self.fail(f"Unexpected API request: {method} {path}")

        with tempfile.TemporaryDirectory() as tmp:
            receipt = Path(tmp) / "built.json"
            resources = Path(tmp) / "resources.json"
            resources.write_text(json.dumps({"organization_id": "org", "agents": {}}), encoding="utf-8")
            receipt.write_text(
                json.dumps(
                    {
                        "organization_id": "org",
                        "workflows": {k: k for k in ("main", "01", "02", "03", "04", "builder")},
                        "builds": {"main": baseline},
                        "builder_state": {
                            "draft_revision": 2,
                            "candidate_publication": {"id": "builder-v1"},
                            "native_graph_sha256": graph_digest(builder_graph),
                        },
                    }
                ),
                encoding="utf-8",
            )
            argv = [
                "build_workflows",
                "--organization",
                "org",
                "--parent",
                "main",
                "--resources",
                str(resources),
                "--receipt",
                str(receipt),
            ]
            with (
                patch.object(sys, "argv", argv),
                patch("blueprints.blueprints", return_value=[{"key": "main"}]),
                patch("compiler.compile_blueprint", return_value={"graph": builder_graph}),
                patch.object(build_workflows, "Client") as client_class,
            ):
                client = client_class.return_value
                client.call.side_effect = api
                client.listing.return_value = []
                client.base_url = "http://test.invalid"
                client.session.post.return_value.json.return_value = {"id": "new-run"}
                client.session.get.return_value.content = compiled
                with self.assertRaisesRegex(RuntimeError, "409 draft revision conflict"):
                    build_workflows.main()
                saved = json.loads(receipt.read_text(encoding="utf-8"))["builds"]["main"]
                self.assertEqual(saved.pop("pending")["expected_revision"], 3)
                self.assertEqual(saved, baseline)
                with self.assertRaisesRegex(RuntimeError, "Workflow draft changed outside this installation: main"):
                    build_workflows.main()
                self.assertEqual(patch_revisions, [3])
                self.assertEqual(remote["draft_graph"], {"nodes": ["editor-change"]})
                client.session.post.assert_called_once()


if __name__ == "__main__":
    unittest.main()
