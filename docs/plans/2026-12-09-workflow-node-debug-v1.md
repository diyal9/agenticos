# Workflow node data and debug v1

Base: `bc2cfd78d706043b4a9c93435d3095b46ee95ee2`.

User outcome: inspect a selected node's input sources, declared fields and actual
output, then test that node with explicit sample data without replaying the whole
workflow. Deliver an isolated preview using 试玩反馈整理. Do not update daily
port 3000 or exercise 滚铁环.

| ID | Owner | Dependency | Observable acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| IO1 | Console | Existing catalog and binding contracts | Clicking a node exposes field-level input sources, required/type information and output schema/data; missing data is explicit | In progress | Pending |
| DBG1 | Server + console | Existing step-test admission contract | A sample or previous result can test only the selected node; upstream execution is never silently replayed | In progress | Pending |
| DBG2 | Console | DBG1 | Progress, result, errors and duration are visible; switching nodes does not mix test state | Pending | Pending |
| SAFE1 | Server + QA | DBG1 | Permissions, invalid input and unavailable upstream samples refuse clearly; write/model effects are explained | Pending | Pending |
| UAT1 | Lead + QA | IO1, DBG1, DBG2, SAFE1 | Isolated clone opens 试玩反馈整理 and completes a real node test; source and published versions in daily deployment remain unchanged | Pending | Pending |

Scope: reuse existing workflow node catalog, binding selection, test-run service,
editor store and run result components. No new production node kind, new engine,
workflow publication, automatic upstream rerun or large canvas redesign.

Verification: focused regression files locally; remote CI/CodeQL for the exact
candidate; independent diff review and actual browser UAT against isolated data.
Record final build, pass/fail/blocked cases, screenshots and remaining limits in
the delivery report. No business approvals or external game creation.
