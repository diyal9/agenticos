"""Install the benchmark's reviewed resources through one member's normal API."""

# ruff: noqa: RUF001 - The Chinese draft-test prompt and publication note use native punctuation.

import argparse
import hashlib
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

import requests


class Client:
    def __init__(self, base_url: str, organization_id: str) -> None:
        self.organization_id = organization_id
        self.base_url = base_url.rstrip("/")
        self.session = requests.Session()
        self.session.trust_env = False
        response = self.session.post(
            self.base_url + "/auth/login",
            data={
                "username": os.environ.pop("UAT_USER"),
                "password": os.environ.pop("UAT_PASSWORD"),
            },
            timeout=30,
        )
        response.raise_for_status()
        self.session.headers.update(
            Authorization="Bearer " + response.json()["access_token"],
            **{"X-Organization-Id": organization_id},
        )

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        response = self.session.request(method, self.base_url + path, json=body, timeout=240)
        if not response.ok:
            raise RuntimeError(f"{method} {path}: {response.status_code} {response.text[:900]}")
        if response.status_code == 204 or not response.content:
            return {"status": "validated"}
        return response.json()

    def listing(self, path: str) -> list[dict]:
        result = []
        while True:
            page = self.call("GET", f"{path}?skip={len(result)}&limit=100")
            result.extend(page["items"])
            if len(result) >= page["total"]:
                return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://localhost:8000/api/v1")
    parser.add_argument("--organization", required=True)
    parser.add_argument("--model-profile", required=True)
    parser.add_argument("--receipt", type=Path, required=True)
    parser.add_argument(
        "--publish",
        action="store_true",
        help="Publish only roles whose recorded draft check passed",
    )
    options = parser.parse_args()
    install(Client(options.api, options.organization), options)


def role_spec(role: dict, output_schema: dict, receipt: dict) -> dict:
    """Pin the complete v16 behavior, including defaults the API expands on GET."""
    budget_notice = {
        "enabled": True,
        "to": ["admins", "owner"],
        "user_ids": [],
        "group_ids": [],
    }
    return {
        "spec_version": 16,
        "name": role["name"],
        "description": role["description"],
        "instructions": role["instructions"],
        "skip_document_text_companions": False,
        "variables": [],
        "starters": [],
        "show_starters": True,
        "starter_titles": {},
        "starter_icons": {},
        "time_zone": "system",
        "model_profile_id": receipt["model_profile_id"],
        "model_settings": {"max_tokens": 6000, "temperature": 0.2},
        "model_credential_mode": "organization",
        "capabilities": [
            {
                "id": "skills",
                "config": {},
                "approval": "default",
                "tool_approval": {},
                "tool_overrides": {},
                "secret_id": None,
                "enabled": True,
            }
        ],
        "table_bindings": [],
        "collection_ids": [],
        "skill_bindings": [],
        "skill_ids": [receipt["skills"][key] for key in role["skill_keys"]],
        "context_ids": [receipt["context"][key] for key in role["context_keys"]],
        "mcp_servers": [],
        "subagents": [],
        "external_agents": [],
        "max_steps": 8,
        "output_schema": output_schema,
        "loop_guard": {
            "enabled": True,
            "repeats": 4,
            "cycles": 3,
            "within_response": False,
        },
        "reviewers": [],
        "code_mode": {"enabled": False, "max_tool_calls": 100},
        "budget": None,
        "notifications": {
            "budget": budget_notice,
            "approvals": {**budget_notice, "to": ["initiator", "admins"]},
            "usage": {**budget_notice, "enabled": False},
        },
        "observability": None,
        "speech_to_text": None,
        "voice": None,
    }


def fingerprint(spec: dict) -> str:
    encoded = json.dumps(spec, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def check_fields(item: dict, expected: dict, label: str) -> None:
    for field, value in expected.items():
        if field not in item or item[field] != value:
            raise RuntimeError(f"{label}: unexpected {field}; reconcile the recorded resource before installing")


def check_role(client: Client, item: dict, spec: dict) -> str:
    check_fields(
        item,
        {"name": spec["name"], "visibility": "org", "tags": ["game-product-benchmark"]},
        spec["name"],
    )
    actual = fingerprint(item["draft_spec"])
    if actual != fingerprint(spec):
        raise RuntimeError(f"{spec['name']}: the complete draft spec differs from the benchmark")
    if item["current_version_id"]:
        version = client.call("GET", f"/agents/{item['id']}/versions/{item['current_version_id']}")
        if fingerprint(version["spec"]) != actual:
            raise RuntimeError(f"{spec['name']}: the published version differs from the draft")
    return actual


def recorded_resource(client: Client, path: str, listing: list, name: str, expected_id: str | None) -> dict | None:
    # These read schemas omit organization_id. Membership in this tenant-scoped listing
    # and a same-tenant detail read must both agree with the installation receipt.
    matches = [item for item in listing if item["name"] == name]
    if expected_id is None and not matches:
        return None
    if len(matches) != 1 or matches[0]["id"] != expected_id:
        raise RuntimeError(f"{path}/{name}: resource identity conflicts with the installation receipt")
    item = client.call("GET", f"{path}/{expected_id}")
    check_fields(item, {"id": expected_id, "name": name}, name)
    if "organization_id" in item:
        check_fields(item, {"organization_id": client.organization_id}, name)
    return item


def install(client: Client, options: argparse.Namespace) -> None:
    resources = Path(__file__).parents[1] / "resources"
    roles = json.loads((resources / "roles.json").read_text(encoding="utf-8"))
    skills = json.loads((resources / "skills.json").read_text(encoding="utf-8"))
    receipt = {
        "organization_id": options.organization,
        "model_profile_id": options.model_profile,
        "context": {},
        "skills": {},
        "agents": {},
    }
    if options.receipt.exists():
        receipt = json.loads(options.receipt.read_text(encoding="utf-8"))
        if (receipt["organization_id"], receipt["model_profile_id"]) != (
            options.organization,
            options.model_profile,
        ):
            raise RuntimeError("Receipt belongs to another installation")

    def save() -> None:
        options.receipt.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=options.receipt.parent, suffix=".tmp", delete=False
        ) as temporary:
            temp = Path(temporary.name)
            json.dump(receipt, temporary, ensure_ascii=False, indent=2)
        try:
            temp.replace(options.receipt)
        finally:
            temp.unlink(missing_ok=True)

    name = "game-product-benchmark"
    context = {
        "name": name,
        "description": "游戏产品立项与开工准备的同版交付合同",
        "content": (resources / "context.txt").read_text(encoding="utf-8").strip(),
        "format": "txt",
        "mode": "inject",
        "visibility": "org",
    }
    desired = [("context", name, context)]
    for skill in skills["skills"]:
        desired.append(
            (
                "skills",
                skill["key"],
                {
                    "name": skill["name"],
                    "description": skill["description"],
                    "content": skill["body"],
                    "category": "game-product",
                    "visibility": "org",
                    "manifest_metadata": {
                        "benchmark_key": skill["key"],
                        "sources": skill["sources"],
                    },
                },
            )
        )

    # Preflight all three collections before creating anything or spending model budget.
    listings = {bucket: client.listing("/" + bucket) for bucket in ("context", "skills", "agents")}
    for bucket, key, body in desired:
        found = recorded_resource(
            client,
            "/" + bucket,
            listings[bucket],
            body["name"],
            receipt[bucket].get(key),
        )
        if found:
            guard = {"enabled": True} if bucket == "context" else {"resources": []}
            check_fields(found, body | guard, body["name"])
    for role in roles["roles"]:
        recorded = receipt["agents"].get(role["key"], {})
        found = recorded_resource(client, "/agents", listings["agents"], role["name"], recorded.get("id"))
        if found:
            check_role(client, found, role_spec(role, roles["output_schema"], receipt))

    for bucket, key, body in desired:
        if key not in receipt[bucket]:
            created = client.call("POST", "/" + bucket, body)
            receipt[bucket][key] = created["id"]
            save()

    for role in roles["roles"]:
        key = role["key"]
        spec = role_spec(role, roles["output_schema"], receipt)
        recorded = receipt["agents"].get(key)
        if not recorded:
            created = client.call(
                "POST",
                "/agents",
                {
                    "spec": spec,
                    "visibility": "org",
                    "tags": ["game-product-benchmark"],
                },
            )
            recorded = {"id": created["id"], "name": created["name"]}
            receipt["agents"][key] = recorded
            save()
        path = "/agents/" + recorded["id"]
        current = client.call("GET", path)
        tested_spec = check_role(client, current, spec)
        checked = client.call("POST", path + "/validate")
        recorded["validation"] = checked
        prompt = (
            "这是工作流角色的隔离合同演练，不是游戏创作或真实签认。"
            "阶段是输入材料检查。唯一原始材料ID是 QA-INPUT-01，原话为："
            "‘我想验证玩家能否理解一次操作、结算并重开。’未提供候选、三方收件人或制作人签名。"
            "仅列出当前阶段缺少什么，不创建游戏，不伪造任何来源、指纹、人物或签认。"
            "返回约定结构，draft可为空，blockers至少包含一个具体缺项，evidence_refs只能引用QA-INPUT-01。"
        )
        result = recorded.get("draft_test") if recorded.get("tested_spec_sha256") == tested_spec else None
        if result is None:
            result = client.call("POST", path + "/run", {"draft": True, "prompt": prompt})
        if result.get("status") != "completed" or not result.get("run_id"):
            raise RuntimeError("Role draft check did not complete")
        structured = result.get("structured")
        if (
            not isinstance(structured, dict)
            or set(structured) != {"draft", "blockers", "evidence_refs"}
            or not isinstance(structured["draft"], dict)
            or not isinstance(structured["blockers"], list)
            or not structured["blockers"]
            or not all(isinstance(b, str) and b.strip() for b in structured["blockers"])
        ):
            raise RuntimeError("Role failed to retain the missing-evidence blocker")
        if not isinstance(structured["evidence_refs"], list) or not all(
            r == "QA-INPUT-01" for r in structured["evidence_refs"]
        ):
            raise RuntimeError("Role invented an evidence reference")
        current = client.call("GET", path)
        check_role(client, current, spec)
        recorded.update(
            draft_test=result,
            tested_spec_sha256=tested_spec,
            current_version_id=current["current_version_id"],
        )
        save()
        print("agent tested", key, tested_spec, flush=True)  # noqa: T201 - CLI progress
        if options.publish and not current["current_version_id"]:
            publication = client.call(
                "POST",
                path + "/publish",
                {"note": "f9-product 同版产品管线角色；结构化草稿与缺证据拒绝已实测"},
            )
            current = client.call("GET", path)
            check_fields(current, {"current_version_id": publication["id"]}, role["name"])
            check_role(client, current, spec)
            recorded.update(
                publication=publication,
                current_version_id=current["current_version_id"],
            )
            save()


if __name__ == "__main__":
    main()
