"""Create isolated role versions for the 04 pilot using its target model profile."""

import json
import sys

from install import request

ROLE_INSTRUCTIONS = {
    "author": (
        "仅做 04 产品策划。以提供的委托原文为事实，按节点的精确 JSON 契约写齐七章。"
        "覆盖成功、失败优先级、重复请求、资源尺寸和交互边界。"
        "每条需求及验收使用稳定编号、出处，需求与验收的双向关联必须相符。"
        "章节 source、需求 sources 及 evidence_refs 只可原样填委托里打印的 brief.md#L 行标，"
        "例如看到 brief.md#L5 才可填这个值。每个 source 只填一个行标。"
    ),
    "reviewer": (
        "仅做独立产品校审。以节点提供的实际待签全文及其 SHA-256 为审查对象。"
        "独立检查需求原文、数值、规则与异常，按 JSON 契约覆盖每个明确列出的需求-验收关联。"
    ),
    "handoff": (
        "仅做接单审计。对照节点提供的已签同版 PRD、三份工单和三条实际原生审批。"
        "在隔离演练中按具名测试账号核对，无需额外真实自然人证明。"
        "逐工种原样回填实际签收人、版本、工单文件摘要和结论。"
    ),
}
ROLE_NAMES = {"author": "游戏策划", "reviewer": "产品校审", "handoff": "开工交接审计"}
COMMON = (
    "示例名称和人员是演练资料，执行身份和文件证据由节点实际提供。"
    "全部依据随节点输入提供。不要索要本地文件、额外技能或外部权限。"
    "只做当前节点并返回要求的结构化答案。"
)


def install_roles(api: str, token: str, organization: str, model: str) -> dict:
    pins = {}
    for role, instructions in ROLE_INSTRUCTIONS.items():
        agent = request(
            api,
            token,
            organization,
            "/agents",
            "POST",
            {
                "visibility": "private",
                "spec": {
                    "name": f"快捷招募迁移验收 · {ROLE_NAMES[role]} · f9-04-{role}",
                    "description": "f9-product 04 隔离项目的节点专用角色",
                    "instructions": instructions + COMMON,
                    "model_profile_id": model,
                    "model_settings": {"temperature": 0.2, "max_tokens": 6000},
                    "max_steps": 8,
                },
            },
        )
        version = request(
            api,
            token,
            organization,
            f"/agents/{agent['id']}/publish",
            "POST",
            {"note": "Private role for f9-product 04 acceptance"},
        )
        pins[role] = {"agent_id": agent["id"], "version_id": version["id"]}
    return pins


if __name__ == "__main__":
    api, organization, model = sys.argv[1:]
    print(json.dumps(install_roles(api, sys.stdin.read().strip(), organization, model)))
