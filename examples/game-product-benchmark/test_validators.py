"""Run the self-contained packet contract with trusted approval and artifact bindings."""

import copy
import hashlib
import json
import unittest
from uuid import NAMESPACE_URL, uuid5

from adapters import prepare
from validators import (
    CHAPTERS,
    FIVE,
    LOOP,
    SEQUENCE,
    TEAMS,
    code_for,
    run_action,
)


def stable(name):
    return str(uuid5(NAMESPACE_URL, name))


def root(mode="rehearsal"):
    producer = stable("producer")
    return {
        "project_id": "project-example",
        "mode": mode,
        "round_id": "round-01",
        "version": "1.1",
        "supersedes_run_id": None,
        "brief": "Review the linked source packet.",
        "producer_user_id": producer,
        "recipient_user_ids": {role: stable(role) if mode == "production" else producer for role in TEAMS},
    }


def statement(label):
    return {
        "text": "Recorded observation for " + label,
        "source": "record/brief#" + label,
    }


def sample(action, packet):
    args = {"packet": packet}
    if action in ("orders", "finish"):
        return args
    data = {}
    source = "record/acceptance#round-01"
    version = packet["version"]
    if action == "intake":
        data = {key: statement(key) for key in ("player", "hypothesis", "pace")}
        data["five"] = {key: statement(key) | {"quote": "Verbatim note for " + key} for key in FIVE}
        data["acceptance"] = [
            {
                "id": "C1",
                "given": "Started a session",
                "when": "Player finishes",
                "then": "Results display a score",
                "evidence": source,
                "source": source,
            }
        ]
    elif action == "scope":
        data = {
            "choices": [
                {
                    "id": "D1",
                    "blocking": True,
                    "answer": "Keep restart",
                    "question": "Retry?",
                    "source": source,
                }
            ],
            "loop": {key: statement(key) for key in LOOP},
        }
    elif action == "play":
        manifest = {
            "project_id": packet["project_id"],
            "build_id": "build-001",
            "entry_url": "https://preview.example/play",
            "befancy_conversation_url": "https://workbench.example/conversations/1",
            "artifact_sha256": hashlib.sha256(b"sample candidate").hexdigest(),
        }
        args.update(
            artifact_sha256=hashlib.sha256(b"sample candidate").hexdigest(),
            artifact_byte_size=len(b"sample candidate"),
            artifact_file_id=stable("uploaded-candidate"),
        )
        args["manifest_text"] = json.dumps(manifest, indent=2)
        fingerprint = hashlib.sha256(args["manifest_text"].encode()).hexdigest()
        args.update(
            manifest_sha256=fingerprint,
            manifest_file_id=stable("manifest"),
            manifest_byte_size=len(args["manifest_text"].encode()),
        )
        reference = {
            "build_id": manifest["build_id"],
            "manifest_sha256": fingerprint,
            "source": source,
        }
        data = {
            "manifest": manifest,
            "manifest_sha256": fingerprint,
            "qa": reference
            | {
                "steps": {k: statement(k) for k in LOOP},
                "case_results": [
                    {
                        "id": case["id"],
                        "observed": "Recorded result for " + case["id"],
                        "source": source,
                        "verdict": "pass",
                    }
                    for case in packet["records"]["intake"]["data"]["acceptance"]
                ],
            },
            "feedback": reference | {"text": "I finished one session and restarted."},
            "open_issues": [],
        }
    elif action == "pack":
        data = {
            "version": version,
            "structure": statement("structure"),
            "rationale": statement("rationale"),
        }
    elif action == "prd_entry":
        data = {
            "entry_kind": "existing_prd",
            "version": version,
            "scope": statement("delegation"),
            "source_refs": [source],
            "unverified": ["First three stages were not run."],
        }
    elif action == "prd":
        data = {
            "version": version,
            "sections": {k: statement(k) for k in CHAPTERS},
            "requirements": [
                {
                    "id": "R1",
                    "text": "The scoreboard preserves the final score.",
                    "sources": [source],
                    "teams": list(TEAMS),
                    "acceptance_ids": ["C1"],
                }
            ],
            "acceptance": [
                {
                    "id": "C1",
                    "given": "A final score",
                    "when": "Session finishes",
                    "then": "Score is displayed",
                    "evidence": source,
                    "covers": ["R1"],
                }
            ],
        }
    elif action == "review":
        doc = prepare("export", {"packet": packet})["documents"]["prd_md"].encode()
        args.update(
            document_sha256=hashlib.sha256(doc).hexdigest(),
            document_byte_size=len(doc),
            document_file_id=stable("prd-preview"),
        )
        data = {
            "version": version,
            "subject_sha256": args["document_sha256"],
            "checks": [
                {
                    "requirement_id": "R1",
                    "acceptance_ids": ["C1"],
                    "source": source,
                    "verdict": "pass",
                }
            ],
        }
    else:
        subject = "order_" + action[8:] if action.startswith("receipt_") else "prd" if action == "signature" else "pack"
        sha = packet["hashes"][subject]
        if action.startswith("receipt_"):
            doc = prepare("export", {"packet": packet})["documents"][action[8:] + "_md"].encode()
            sha = hashlib.sha256(doc).hexdigest()
            args.update(
                document_sha256=sha,
                document_byte_size=len(doc),
                document_file_id=stable(subject),
            )
        elif action == "signature":
            sha = packet["records"]["review"]["artifact"]["sha256"]
        data = {"version": version, "subject_sha256": sha}
    if action in ("prd", "review"):
        args.update(agent_run_id=stable("run:" + action), agent_id=stable("agent:" + action))
    elif action != "pack":
        person = (
            packet["recipient_user_ids"][action[8:]] if action.startswith("receipt_") else packet["producer_user_id"]
        )
        minute = 0 if action == "prd_entry" else SEQUENCE.index(action)
        args.update(
            decision="approved",
            actor_id=person,
            decided_at=f"2026-12-08T05:{minute:02d}:00+00:00",
            note="Confirmed the referenced " + action,
        )
    args["draft"] = data
    return args


def examples(sequence=SEQUENCE, mode="rehearsal"):
    packet = root(mode)
    for action in sequence:
        args = sample(action, packet)
        packet = run_action(action, args)
        yield action, args, packet


class ValidatorTest(unittest.TestCase):
    def test_complete_chain_preserves_signed_clauses_and_honest_status(self):
        for mode in ("production", "rehearsal"):
            history = list(examples(mode=mode))
            self.assertFalse(any(p["production_ready"] for _, _, p in history[:-1]))
            packet = history[-1][2]
            self.assertEqual(packet["production_ready"], mode == "production")
            self.assertEqual(
                packet["outcome"],
                "handoff_completed" if mode == "production" else "rehearsal_completed",
            )
            for order in packet["orders"].values():
                self.assertEqual(
                    order["requirements"],
                    packet["records"]["prd"]["data"]["requirements"],
                )
                self.assertEqual(
                    order["prd_sha256"],
                    packet["records"]["review"]["artifact"]["sha256"],
                )

    def test_missing_and_stale_inputs_stop_the_chain(self):
        inputs = {name: args for name, args, _ in examples()}
        for name, key in [
            ("intake", "five"),
            ("scope", "choices"),
            ("play", "feedback"),
            ("pack", "structure"),
            ("prd", "sections"),
            ("review", "checks"),
            ("signature", "subject_sha256"),
        ]:
            args = copy.deepcopy(inputs[name])
            del args["draft"][key]
            with self.subTest(name=name), self.assertRaises(ValueError):
                run_action(name, args)
        args = copy.deepcopy(inputs["play"])
        args["manifest_sha256"] = hashlib.sha256((args["manifest_text"] + "\n").encode()).hexdigest()
        with self.assertRaisesRegex(ValueError, "manifest file bytes"):
            run_action("play", args)
        for name in (
            "material_vote",
            "feel_vote",
            "signature",
            "receipt_art",
            "receipt_server",
            "receipt_client",
        ):
            for replacement in (
                {"actor_id": stable("wrong")},
                {"decision": "rejected"},
                {"note": ""},
            ):
                with (
                    self.subTest(name=name, replacement=replacement),
                    self.assertRaises(ValueError),
                ):
                    run_action(name, inputs[name] | replacement)
            args = copy.deepcopy(inputs[name])
            args["draft"]["subject_sha256"] = "3" * 64
            with self.assertRaisesRegex(ValueError, "Stale version"):
                run_action(name, args)
        args = copy.deepcopy(inputs["prd"])
        args["draft"]["acceptance"][0]["covers"] = ["R2"]
        with self.assertRaisesRegex(ValueError, "both directions"):
            run_action("prd", args)
        args = copy.deepcopy(inputs["review"])
        args["agent_id"] = inputs["prd"]["agent_id"]
        with self.assertRaisesRegex(ValueError, "Author cannot review"):
            run_action("review", args)
        args = copy.deepcopy(inputs["review"])
        args["draft"]["checks"] = []
        with self.assertRaisesRegex(ValueError, "incomplete"):
            run_action("review", args)
        args = copy.deepcopy(inputs["orders"])
        args["packet"]["records"]["prd"]["data"]["requirements"][0]["text"] = "changed"
        with self.assertRaisesRegex(ValueError, "fingerprint mismatch"):
            run_action("orders", args)

    def test_duplicate_vote_and_modified_round_are_refused(self):
        rows = {action: args for action, args, _ in examples()}
        args = copy.deepcopy(rows["feel_vote"])
        args["decided_at"] = rows["material_vote"]["decided_at"]
        with self.assertRaisesRegex(ValueError, "Replayed approval"):
            run_action("feel_vote", args)
        args = copy.deepcopy(rows["signature"])
        args["packet"]["round_id"] = "different-round"
        with self.assertRaisesRegex(ValueError, "fingerprint mismatch"):
            run_action("signature", args)
        args = copy.deepcopy(rows["signature"])
        args["packet"]["authority"] = "delegated"
        with self.assertRaisesRegex(ValueError, "Unexpected or missing fields"):
            run_action("signature", args)

    def test_play_binds_a_real_uploaded_file_and_checks_its_bytes(self):
        args = next(data for name, data, _ in examples() if name == "play")
        valid = run_action("play", args)
        self.assertEqual(
            valid["records"]["play"]["artifact"],
            {
                "sha256": args["artifact_sha256"],
                "file_id": args["artifact_file_id"],
                "byte_size": args["artifact_byte_size"],
            },
        )
        for override in (
            {"artifact_sha256": "0" * 64},
            {"artifact_byte_size": 0},
            {"artifact_file_id": "wrong"},
        ):
            with self.subTest(override=override), self.assertRaises(ValueError):
                run_action("play", args | override)

    def test_same_build_play_observes_every_signed_intake_acceptance(self):
        data = sample("intake", root())
        data["draft"]["acceptance"].append(dict(data["draft"]["acceptance"][0], id="C2"))
        first = run_action("intake", data)
        scoped = run_action("scope", sample("scope", first))
        args = sample("play", scoped)
        rows = args["draft"]["qa"]["case_results"]
        actual = run_action("play", args)
        self.assertEqual(actual["records"]["play"]["data"]["qa"]["case_results"], rows)
        for bad in (
            [],
            rows[:1],
            rows + [rows[0]],
            [rows[0], dict(rows[1], id="C3")],
            [rows[0], dict(rows[1], verdict="fail")],
            [rows[0], dict(rows[1], observed="")],
            [rows[0], dict(rows[1], source="unknown")],
        ):
            invalid = copy.deepcopy(args)
            invalid["draft"]["qa"]["case_results"] = bad
            with self.subTest(rows=bad), self.assertRaises(ValueError):
                run_action("play", invalid)
        json_record = prepare("human:play", {"packet": scoped})["proposal"]
        skeleton = json.loads(json_record)["submission"]["draft"]["qa"]["case_results"]
        self.assertEqual([r["id"] for r in skeleton], ["C1", "C2"])
        self.assertTrue(all(r["observed"] == r["source"] == r["verdict"] == "" for r in skeleton))

    def test_original_manifest_bom_and_binary_checksum_bind_the_reviewed_bytes(self):
        args = next(args for action, args, _ in examples() if action == "play")
        digest = hashlib.sha256(args["manifest_text"].encode("utf-8-sig")).hexdigest()
        args["manifest_sha256"] = digest
        args["manifest_byte_size"] += 3
        for record in (args["draft"], args["draft"]["qa"], args["draft"]["feedback"]):
            record["manifest_sha256"] = digest
        packet = run_action("play", args)
        self.assertEqual(packet["records"]["play"]["manifest_file"]["sha256"], digest)
        with self.assertRaisesRegex(ValueError, "manifest file bytes"):
            run_action("play", args | {"manifest_sha256": "0" * 64})

    def test_signatures_and_receipts_match_immutable_document_bytes(self):
        rows = {a: (args, p) for a, args, p in examples()}
        final = rows["finish"][1]
        docs = prepare("export", {"packet": final})["documents"]
        for role in TEAMS:
            record = final["records"]["receipt_" + role]
            self.assertEqual(
                record["artifact"]["sha256"],
                hashlib.sha256(docs[role + "_md"].encode()).hexdigest(),
            )
            self.assertNotEqual(record["artifact"]["sha256"], final["hashes"]["order_" + role])
            args = rows["receipt_" + role][0]
            with self.assertRaisesRegex(ValueError, "Stale version"):
                run_action(
                    "receipt_" + role,
                    args | {"document_sha256": final["hashes"]["order_" + role]},
                )
        actual = hashlib.sha256(docs["prd_md"].encode()).hexdigest()
        self.assertEqual(final["records"]["signature"]["data"]["subject_sha256"], actual)
        self.assertNotEqual(actual, final["hashes"]["prd"])

    def test_independent_review_covers_each_requirement_case_link_once(self):
        prd_args = next(args for action, args, _ in examples() if action == "prd")
        draft = prd_args["draft"]
        draft["requirements"][0]["acceptance_ids"] = ["C1", "C2"]
        draft["requirements"].append(dict(draft["requirements"][0], id="R2", acceptance_ids=["C2"]))
        draft["acceptance"].append(dict(draft["acceptance"][0], id="C2", covers=["R1", "R2"]))
        packet = run_action("prd", prd_args)
        args = sample("review", packet)

        def row(req, cases, source):
            return {"requirement_id": req, "acceptance_ids": cases, "source": source, "verdict": "pass"}

        first = row("R1", ["C1"], "record/trace#one")
        second = row("R1", ["C2"], "record/trace#two")
        shared = row("R2", ["C2"], "record/trace#shared")
        grouped = row("R1", ["C1", "C2"], "record/trace#grouped")
        for checks in ([first, second, shared], [grouped, shared]):
            with self.subTest(accepted=checks):
                result = run_action("review", args | {"draft": dict(args["draft"], checks=checks)})
                self.assertEqual(result["records"]["review"]["data"]["checks"], checks)
        for checks in (
            [first, shared],
            [grouped, first, shared],
            [grouped, shared, row("R2", ["C1"], "record/trace#unexpected")],
            [first, second, dict(shared, verdict="fail")],
            [grouped, dict(shared, requirement_id="unknown")],
            [grouped, dict(shared, acceptance_ids=["unknown"])],
            [grouped, dict(shared, acceptance_ids=["C2", "C2"])],
        ):
            with self.subTest(refused=checks), self.assertRaises(ValueError):
                run_action("review", args | {"draft": dict(args["draft"], checks=checks)})

    def test_production_alternative_entry_refuses_unverified_items(self):
        args = sample("prd_entry", root("production"))
        with self.assertRaisesRegex(ValueError, "Resolve unverified items"):
            run_action("prd_entry", args)
        args["draft"]["unverified"] = []
        self.assertEqual(run_action("prd_entry", args)["stage_statuses"]["3"], "not_run")

    def test_alternative_entry_does_not_credit_prototype_phases(self):
        history = list(examples(("prd_entry",) + SEQUENCE[6:]))
        self.assertEqual(
            history[-1][2]["stage_statuses"],
            {"1": "not_run", "2": "not_run", "3": "not_run", "4": "completed"},
        )

    def test_strict_production_assignment_and_no_fabricated_approval(self):
        with self.assertRaisesRegex(ValueError, "three distinct"):
            run_action("intake", sample("intake", root() | {"mode": "production"}))
        packet = root("production")
        args = sample("intake", packet)
        with self.assertRaisesRegex(ValueError, "recorded approval"):
            run_action("intake", {"packet": packet, "draft": args["draft"]})
        with self.assertRaises(ValueError):
            run_action(
                "intake",
                args
                | {
                    "draft": {
                        "draft": args["draft"],
                        "blockers": ["open"],
                        "evidence_refs": ["docs/a"],
                    }
                },
            )
        success = run_action(
            "intake",
            args
            | {
                "draft": json.dumps(
                    {
                        "draft": args["draft"],
                        "blockers": [],
                        "evidence_refs": ["docs/a"],
                    }
                )
            },
        )
        self.assertEqual(success["step"], "intake")

    def test_code_fits_monty_node_and_ends_in_action(self):
        for action in SEQUENCE + ("prd_entry",):
            code = code_for(action)
            self.assertLessEqual(len(code), 50000)
            self.assertTrue(code.rstrip().endswith("run_action(" + repr(action) + ", args)"))
            self.assertNotIn("from pathlib", code)


if __name__ == "__main__":
    unittest.main()
