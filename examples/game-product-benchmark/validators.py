"""Contracts executed by the benchmark workflows in Monty and by their local tests."""

import hashlib
import json
import re
from datetime import datetime

TEAMS = ("art", "server", "client")
FIVE = ("direction", "reference_image", "gameplay", "reference_game", "structure")
LOOP = ("enter", "act", "advance", "settle", "restart")
CHAPTERS = (
    "goals_scope",
    "rules_exceptions",
    "configuration",
    "art",
    "server",
    "client",
    "acceptance",
)
ROOT = (
    "project_id",
    "mode",
    "producer_user_id",
    "recipient_user_ids",
    "version",
    "round_id",
    "supersedes_run_id",
    "brief",
)
SEQUENCE = (
    "intake",
    "scope",
    "play",
    "pack",
    "material_vote",
    "feel_vote",
    "prd",
    "review",
    "signature",
    "orders",
    "receipt_art",
    "receipt_server",
    "receipt_client",
    "finish",
)
PRD_SEQUENCE = ("prd_entry",) + SEQUENCE[6:]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def shape(value, keys, field):
    require(
        isinstance(value, dict) and set(value) == set(keys),
        "Unexpected or missing fields in " + field,
    )
    return value


def clean(value, field):
    require(isinstance(value, str) and bool(value.strip()), field + " must contain text")
    return value


def located(value, field):
    clean(value, field)
    target, marker, anchor = value.partition("#")
    has_anchor = bool(target.strip() and marker and anchor.strip())
    if "://" in target:
        valid_location = re.fullmatch(r"[a-zA-Z][a-zA-Z0-9+.-]*://[^/\s#]+(?:/[^\s]*)?", target)
    else:
        valid_location = "/" in target.strip("/") and not target.endswith("/")
    require(
        value == value.strip() and (has_anchor or valid_location),
        field + " must identify a source URL, path or anchored reference",
    )
    return value


def statement(value, field):
    shape(value, ("text", "source"), field)
    clean(value["text"], field + ".text")
    located(value["source"], field + ".source")


def statements(mapping, keys, field):
    shape(mapping, keys, field)
    for key in keys:
        statement(mapping[key], field + "." + key)


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def fingerprint(value, field):
    require(
        isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value),
        field + " must be a lowercase SHA-256",
    )
    return value


def uid(value, field):
    require(
        isinstance(value, str)
        and re.fullmatch("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", value)
        and value != "00000000-0000-0000-0000-000000000000",
        field + " must be a UUID",
    )
    return value


def distinct(values, field):
    require(
        isinstance(values, list) and len(values) > 0 and len(set(values)) == len(values),
        field + " must be a nonempty list of distinct values",
    )
    return values


def indexed(rows, field):
    require(isinstance(rows, list) and bool(rows), field + " must contain entries")
    indexed_rows = {}
    for row in rows:
        require(isinstance(row, dict), field + " entry must be an object")
        key = clean(row.get("id"), field + ".id")
        require(
            re.fullmatch("[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", key) and key not in indexed_rows,
            field + " needs unique stable IDs",
        )
        indexed_rows[key] = row
    return indexed_rows


def json_value(value):
    return json.loads(value) if isinstance(value, str) else value


def root_values(packet):
    return {k: packet[k] for k in ROOT}


def identity(root):
    shape(root, ROOT, "project packet")
    for key in ("project_id", "version", "round_id", "brief"):
        value = clean(root[key], key)
        require(
            value.strip().lower() not in ("todo", "tbd", "unknown", "placeholder", "待定", "待填写", "..."),
            "Unresolved root " + key,
        )
    if root["supersedes_run_id"] is not None:
        uid(root["supersedes_run_id"], "supersedes_run_id")
    require(root["mode"] in ("production", "rehearsal"), "Choose production or rehearsal")
    uid(root["producer_user_id"], "producer_user_id")
    owners = shape(root["recipient_user_ids"], TEAMS, "recipient_user_ids")
    for role in TEAMS:
        uid(owners[role], role + " recipient")
    if root["mode"] == "production":
        require(
            len(set(owners.values())) == len(TEAMS),
            "Production requires three distinct recipients",
        )


def start(root):
    identity(root)
    packet = dict(root)
    packet.update(
        {
            "stage": 0,
            "step": "",
            "build_id": "",
            "outcome": "in_progress",
            "production_ready": False,
            "records": {},
            "orders": {},
            "hashes": {"root": digest(root)},
        }
    )
    packet["producer_approver_ids"] = [packet["producer_user_id"]]
    for role in TEAMS:
        packet[role + "_approver_ids"] = [packet["recipient_user_ids"][role]]
    return packet


def seal(action, record, previous):
    return digest({"action": action, "previous_sha256": previous, "record": record})


def order_view(packet):
    if "orders" not in packet["records"]:
        return {}
    return packet["records"]["orders"]["data"]


def check_packet(packet):
    fields = ROOT + (
        "stage",
        "step",
        "build_id",
        "outcome",
        "production_ready",
        "records",
        "orders",
        "hashes",
        "producer_approver_ids",
        "art_approver_ids",
        "server_approver_ids",
        "client_approver_ids",
        "stage_statuses",
    )
    shape(packet, fields, "frozen packet")
    identity(root_values(packet))
    require(
        packet["producer_approver_ids"] == [packet["producer_user_id"]],
        "Invalid producer assignment",
    )
    for role in TEAMS:
        require(
            packet[role + "_approver_ids"] == [packet["recipient_user_ids"][role]],
            "Invalid recipient assignment",
        )
    hashes = {"root": digest(root_values(packet))}
    chain = PRD_SEQUENCE if "prd_entry" in packet["records"] else SEQUENCE
    upto = chain.index(packet["step"]) + 1
    require(set(packet["records"]) == set(chain[:upto]), "Packet history incomplete")
    previous = hashes["root"]
    for action in chain[:upto]:
        hashes[action] = seal(action, packet["records"][action], previous)
        previous = hashes[action]
    orders = order_view(packet)
    for role in orders:
        hashes["order_" + role] = digest(orders[role])
    require(
        packet["hashes"] == hashes and packet["orders"] == orders,
        "Packet fingerprint mismatch",
    )
    require(
        packet["production_ready"] == (packet["step"] == "finish" and packet["mode"] == "production"),
        "Packet completion state changed",
    )
    if "play" in packet["records"]:
        require(
            packet["build_id"] == packet["records"]["play"]["data"]["manifest"]["build_id"],
            "Build history changed",
        )
    require(
        packet["stage"] == checkpoint(packet["step"])
        and packet["stage_statuses"] == stage_states(packet["step"], chain == PRD_SEQUENCE),
        "Stage history changed",
    )
    if packet["step"] == "finish":
        expected = "handoff_completed" if packet["mode"] == "production" else "rehearsal_completed"
    else:
        expected = "in_progress"
    require(packet["outcome"] == expected, "Packet outcome changed")
    return chain


def evidence_list(values, field):
    distinct(values, field)
    for value in values:
        located(value, field)


def read_draft(args):
    draft = json_value(args.get("draft"))
    refs = []
    if isinstance(draft, dict) and "draft" in draft:
        shape(draft, ("draft", "blockers", "evidence_refs"), "Agent answer")
        require(draft["blockers"] == [], "Resolve all agent blockers first")
        refs = draft["evidence_refs"]
        evidence_list(refs, "Agent evidence_refs")
        draft = json_value(draft["draft"])
    require(isinstance(draft, dict), "A structured draft is required")
    return draft, refs


def verified_approval(args, person):
    require(args.get("decision") == "approved", "A recorded approval is required")
    require(uid(args.get("actor_id"), "actor_id") == person, "Wrong approval actor")
    stamp = clean(args.get("decided_at"), "decided_at")
    require(
        datetime.fromisoformat(stamp).utcoffset() is not None,
        "Approval time must include its time zone",
    )
    return {
        "actor_id": person,
        "decided_at": stamp,
        "note": clean(args.get("note"), "Human approval note"),
    }


def agent(args):
    return {
        "agent_id": uid(args.get("agent_id"), "agent_id"),
        "agent_run_id": uid(args.get("agent_run_id"), "agent_run_id"),
    }


def intake(data):
    shape(data, ("five", "player", "hypothesis", "acceptance", "pace"), "intake")
    shape(data["five"], FIVE, "five")
    for key in FIVE:
        row = shape(data["five"][key], ("text", "source", "quote"), "five." + key)
        clean(row["text"], key)
        clean(row["quote"], key + ".quote")
        located(row["source"], key + ".source")
    for item in indexed(data["acceptance"], "intake acceptance").values():
        shape(
            item,
            ("id", "given", "when", "then", "evidence", "source"),
            "intake acceptance",
        )
        for key in ("given", "when", "then"):
            clean(item[key], "criterion " + key)
        for key in ("source", "evidence"):
            located(item[key], key)
    for key in ("player", "hypothesis", "pace"):
        statement(data[key], key)


def scope(data):
    shape(data, ("choices", "loop"), "scope")
    for row in indexed(data["choices"], "choices").values():
        shape(row, ("id", "question", "blocking", "answer", "source"), "choice")
        clean(row["question"], "question")
        require(type(row["blocking"]) is bool, "blocking must be boolean")
        require(isinstance(row["answer"], str), "choice answer must be text")
        if row["blocking"]:
            clean(row["answer"], "Answer all blocking choices")
        located(row["source"], "choice.source")
    statements(data["loop"], LOOP, "loop")


def file_evidence(args, prefix):
    size = args.get(prefix + "_byte_size")
    require(type(size) is int and size > 0, "The uploaded " + prefix + " must be nonempty")
    return {
        "file_id": uid(args.get(prefix + "_file_id"), prefix + ".file_id"),
        "byte_size": size,
        "sha256": fingerprint(args.get(prefix + "_sha256"), prefix + ".sha256"),
    }


def play(data, packet, original, manifest_sha256):
    shape(data, ("manifest", "manifest_sha256", "qa", "feedback", "open_issues"), "play")
    manifest = shape(
        data["manifest"],
        (
            "project_id",
            "build_id",
            "entry_url",
            "befancy_conversation_url",
            "artifact_sha256",
        ),
        "manifest",
    )
    require(
        manifest["project_id"] == packet["project_id"],
        "Candidate belongs to another project",
    )
    clean(manifest["build_id"], "build_id")
    for key in ("entry_url", "befancy_conversation_url"):
        require(
            re.match(r"^https?://[^/\s]+(?:/|$)", clean(manifest[key], key)),
            key + " must be an HTTP URL",
        )
    fingerprint(manifest["artifact_sha256"], "artifact_sha256")
    clean(original, "Original manifest text from file.read")
    require(
        json.loads(original) == manifest and data["manifest_sha256"] == manifest_sha256,
        "Draft must identify the exact original manifest file bytes",
    )
    qa = shape(data["qa"], ("build_id", "manifest_sha256", "steps", "source", "case_results"), "qa")
    feedback = shape(data["feedback"], ("build_id", "manifest_sha256", "text", "source"), "feedback")
    for item in (qa, feedback):
        require(
            item["build_id"] == manifest["build_id"] and item["manifest_sha256"] == data["manifest_sha256"],
            "QA or player feedback names a different build",
        )
        located(item["source"], "same-build evidence")
    statements(qa["steps"], LOOP, "observations")
    accepted = indexed(packet["records"]["intake"]["data"]["acceptance"], "signed intake acceptance")
    observed = indexed(qa["case_results"], "play case results")
    require(set(accepted) == set(observed), "Same-build QA must cover every signed intake acceptance ID exactly once")
    for row in observed.values():
        shape(row, ("id", "observed", "source", "verdict"), "play case result")
        clean(row["observed"], "play case observation")
        located(row["source"], "play case source")
        require(row["verdict"] == "pass", "A signed acceptance case failed the same-build playtest")
    clean(feedback["text"], "producer feedback")
    require(data["open_issues"] == [], "Unresolved playtest issues")
    packet["build_id"] = manifest["build_id"]


def pack(data, packet):
    shape(data, ("version", "structure", "rationale"), "pack")
    for key in ("structure", "rationale"):
        statement(data[key], key)
    require(data["version"] == packet["version"], "Pack version differs from this round")


def bound_target(data, packet, expected):
    shape(data, ("version", "subject_sha256"), "signed target")
    require(
        data["version"] == packet["version"] and data["subject_sha256"] == expected,
        "Stale version or wrong subject SHA",
    )


def alternative(data, packet):
    shape(
        data,
        ("entry_kind", "version", "source_refs", "scope", "unverified"),
        "alternative PRD entry",
    )
    require(
        data["entry_kind"] == "existing_prd" and data["version"] == packet["version"],
        "Unconfirmed alternative PRD version",
    )
    evidence_list(data["source_refs"], "delegated source material")
    statement(data["scope"], "delegated scope")
    if packet["mode"] == "production":
        require(
            data["unverified"] == [],
            "Resolve unverified items before entering production handoff",
        )
    require(isinstance(data["unverified"], list), "Explicitly list unverified items")
    for pending in data["unverified"]:
        clean(pending, "unverified item")


def prd(data, packet):
    shape(data, ("version", "sections", "requirements", "acceptance"), "prd")
    require(data["version"] == packet["version"], "PRD version differs from this round")
    statements(data["sections"], CHAPTERS, "PRD chapters")
    requirements = indexed(data["requirements"], "requirements")
    cases = indexed(data["acceptance"], "acceptance")
    teams = set()
    for row in requirements.values():
        shape(row, ("id", "text", "sources", "teams", "acceptance_ids"), "requirement")
        clean(row["text"], "requirement text")
        evidence_list(row["sources"], "requirement sources")
        roles = distinct(row["teams"], "teams")
        require(set(roles).issubset(set(TEAMS)), "Unexpected requirement team")
        teams.update(roles)
        for key in distinct(row["acceptance_ids"], "requirement acceptance_ids"):
            require(key in cases, "Unknown acceptance ID on requirement")
    require(teams == set(TEAMS), "Each team needs a signed work item")
    for case in cases.values():
        shape(
            case,
            ("id", "given", "when", "then", "evidence", "covers"),
            "acceptance criterion",
        )
        for field in ("given", "when", "then"):
            clean(case[field], field)
        located(case["evidence"], "acceptance evidence")
        distinct(case["covers"], "covered requirements")
        expected = {r["id"] for r in requirements.values() if case["id"] in r["acceptance_ids"]}
        require(
            set(case["covers"]) == expected,
            "Acceptance coverage must match requirements in both directions",
        )


def review(data, packet, reviewer, document_sha256):
    shape(data, ("version", "subject_sha256", "checks"), "independent review")
    require(
        data["version"] == packet["version"] and data["subject_sha256"] == document_sha256,
        "Review must cover this exact PRD revision",
    )
    authored = packet["records"]["prd"]
    require(
        authored["agent"]["agent_run_id"] != reviewer["agent_run_id"]
        and authored["agent"]["agent_id"] != reviewer["agent_id"],
        "Author cannot review their own PRD",
    )
    reqs = indexed(authored["data"]["requirements"], "reviewed requirements")
    require(isinstance(data["checks"], list), "Independent review is incomplete")
    expected = {(req_id, case_id) for req_id, row in reqs.items() for case_id in row["acceptance_ids"]}
    seen = set()
    for check in data["checks"]:
        shape(check, ("requirement_id", "acceptance_ids", "source", "verdict"), "review check")
        require(check["verdict"] == "pass", "Failed independent check")
        located(check["source"], "review evidence")
        for case_id in distinct(check["acceptance_ids"], "review acceptance IDs"):
            edge = (check["requirement_id"], case_id)
            require(edge in expected, "Unknown requirement or acceptance link in independent review")
            require(edge not in seen, "Repeated requirement and acceptance link in independent review")
            seen.add(edge)
    require(seen == expected, "Independent review is incomplete: omitted requirement and acceptance link")


def split_orders(packet):
    signed = packet["records"]["prd"]["data"]
    result = {}
    for role in TEAMS:
        rows = [r for r in signed["requirements"] if role in r["teams"]]
        case_ids = sorted({case for r in rows for case in r["acceptance_ids"]})
        result[role] = {
            "role": role,
            "recipient_user_id": packet["recipient_user_ids"][role],
            "version": packet["version"],
            "project_id": packet["project_id"],
            "round_id": packet["round_id"],
            "prd_sha256": packet["records"]["review"]["artifact"]["sha256"],
            "signature_sha256": packet["hashes"]["signature"],
            "requirements": rows,
            "acceptance_ids": case_ids,
            "acceptance": [case for case in signed["acceptance"] if case["id"] in case_ids],
        }
    return result


def stage_states(step, alt):
    states = dict.fromkeys(["1", "2", "3", "4"], "not_run")
    if not alt:
        states["1"] = "completed"
        if step != "intake":
            states["2"] = "in_progress" if step == "scope" else "completed"
        if step not in ("intake", "scope", "play"):
            states["3"] = "in_progress" if step in ("pack", "material_vote") else "completed"
    if step in PRD_SEQUENCE:
        states["4"] = "completed" if step == "finish" else "in_progress"
    return states


def checkpoint(action):
    if action == "intake":
        return 1
    if action in ("scope", "play"):
        return 2
    if action in ("pack", "material_vote", "feel_vote"):
        return 3
    return 4


def run_action(action, args):
    require(action in SEQUENCE or action == "prd_entry", "Unknown action")
    require(isinstance(args, dict), "Expected named node bindings")
    require(
        set(args).issubset(
            {
                "packet",
                "draft",
                "decision",
                "actor_id",
                "decided_at",
                "note",
                "agent_run_id",
                "agent_id",
                "manifest_text",
                "manifest_sha256",
                "manifest_byte_size",
                "manifest_file_id",
                "document_sha256",
                "document_byte_size",
                "document_file_id",
                "artifact_sha256",
                "artifact_byte_size",
                "artifact_file_id",
            }
        ),
        "Unknown validator argument",
    )
    given = json_value(args["packet"])
    if action in ("intake", "prd_entry"):
        packet = start(given)
        previous = packet["hashes"]["root"]
    else:
        packet = json.loads(canonical(given))
        chain = check_packet(packet)
        require(
            chain.index(packet["step"]) + 1 < len(chain) and chain[chain.index(packet["step"]) + 1] == action,
            "Wrong or missing predecessor for " + action,
        )
        previous = packet["hashes"][packet["step"]]

    record = {}
    data, refs = ({}, []) if action in ("orders", "finish") else read_draft(args)
    if refs:
        record["evidence_refs"] = refs
    if action in (
        "intake",
        "scope",
        "play",
        "material_vote",
        "feel_vote",
        "signature",
        "prd_entry",
    ) or action.startswith("receipt_"):
        person = (
            packet["recipient_user_ids"][action[8:]] if action.startswith("receipt_") else packet["producer_user_id"]
        )
        approval = verified_approval(args, person)
        past = [r["approval"]["decided_at"] for r in packet["records"].values() if "approval" in r]
        for prev_time in past:
            require(
                datetime.fromisoformat(approval["decided_at"]) > datetime.fromisoformat(prev_time),
                "Replayed approval or timestamp predates a frozen predecessor",
            )
        record["approval"] = approval
    if action in ("prd", "review"):
        record["agent"] = agent(args)

    if action == "intake":
        intake(data)
    elif action == "scope":
        scope(data)
    elif action == "play":
        record["manifest_file"] = file_evidence(args, "manifest")
        play(data, packet, args.get("manifest_text"), record["manifest_file"]["sha256"])
        record["artifact"] = file_evidence(args, "artifact")
        require(
            record["artifact"]["sha256"] == data["manifest"]["artifact_sha256"],
            "Uploaded candidate bytes do not match the manifest",
        )
    elif action == "pack":
        pack(data, packet)
    elif action in ("material_vote", "feel_vote"):
        bound_target(data, packet, packet["hashes"]["pack"])
    elif action == "prd_entry":
        alternative(data, packet)
    elif action == "prd":
        prd(data, packet)
    elif action == "review":
        record["artifact"] = file_evidence(args, "document")
        review(data, packet, record["agent"], record["artifact"]["sha256"])
    elif action == "signature":
        bound_target(data, packet, packet["records"]["review"]["artifact"]["sha256"])
    elif action == "orders":
        data = split_orders(packet)
        packet["orders"] = data
        for role in TEAMS:
            packet["hashes"]["order_" + role] = digest(data[role])
    elif action.startswith("receipt_"):
        record["artifact"] = file_evidence(args, "document")
        bound_target(data, packet, record["artifact"]["sha256"])
    elif action == "finish":
        for role in TEAMS:
            receipt = packet["records"]["receipt_" + role]
            require(
                receipt["data"]["subject_sha256"] == receipt["artifact"]["sha256"]
                and receipt["approval"]["actor_id"] == packet["recipient_user_ids"][role],
                "Incomplete handoff for " + role,
            )
        packet["production_ready"] = packet["mode"] == "production"
        packet["outcome"] = "handoff_completed" if packet["production_ready"] else "rehearsal_completed"
        data = {
            "prd_sha256": packet["records"]["review"]["artifact"]["sha256"],
            "order_file_sha256": {role: packet["records"]["receipt_" + role]["artifact"]["sha256"] for role in TEAMS},
        }
    record["data"] = data
    packet["records"][action] = record
    packet["hashes"][action] = seal(action, record, previous)
    packet["step"] = action
    packet["stage"] = checkpoint(action)
    packet["stage_statuses"] = stage_states(action, "prd_entry" in packet["records"])
    return packet


# Host-only API
def code_for(action: str) -> str:
    """Embed the same contract implementation in a code.python.simple node."""
    from pathlib import Path

    if action not in SEQUENCE and action != "prd_entry":
        raise ValueError("Unknown validator action")
    source = Path(__file__).read_text(encoding="utf-8-sig").split("# Host-only API", 1)[0]
    return source + "\nrun_action(" + repr(action) + ", args)\n"
