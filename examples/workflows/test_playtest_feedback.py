"""Run with the backend environment to exercise the portable workflow's actual formatter."""

import json
from pathlib import Path
from unittest import IsolatedAsyncioTestCase, main

from app.agents.capabilities.code_execution._sandbox import execute


class PlaytestFeedbackTest(IsolatedAsyncioTestCase):
    async def render(self, notes: str, groups: list[dict[str, object]]) -> str:
        path = Path(__file__).with_name("playtest-feedback.workflow.json")
        graph = json.loads(path.read_text(encoding="utf-8"))["graph"]
        step = next(
            node
            for node in graph["nodes"]
            if node["definition_id"] == "code.python.simple"
        )
        result, _ = await execute(
            step["config"]["code"],
            inputs={"args": {"notes": notes, "plan": {"groups": groups}}},
            timeout_secs=10,
            max_memory_mb=256,
        )
        self.assertIsInstance(result, str)
        return result

    async def test_overlapping_groups_keep_each_report_once_and_recover_missing_lines(
        self,
    ) -> None:
        reports = ["A：重开卡住，2/3", "B：同一入口，1/2", "C：音效更清楚"]
        result = await self.render(
            "\n\n".join(reports),
            [
                {"category": "issue", "lines": [2, 1, 1], "next_action": "复测重开"},
                {"category": "issue", "lines": [2, 7], "next_action": "重复建议"},
            ],
        )
        for report in reports:
            self.assertEqual(result.count("> " + report), 1)
        self.assertIn("**待核对记录**\n\n> " + reports[2], result)
        self.assertIn("- 复测重开", result)
        self.assertNotIn("重复建议", result)

    async def test_no_groups_retain_freeform_feedback_and_request_details(self) -> None:
        result = await self.render("玩家说这一局很难。", [])
        self.assertIn("**待核对记录**\n\n> 玩家说这一局很难。", result)
        self.assertIn("请补充测试环境", result)


if __name__ == "__main__":
    main()
