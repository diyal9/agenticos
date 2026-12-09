# Workflow node data and debug v1

Base: `bc2cfd78d706043b4a9c93435d3095b46ee95ee2`.

User outcome: inspect a selected node's input sources, declared fields and actual
output, then test that node with explicit sample data without replaying the whole
workflow. Deliver an isolated preview using 试玩反馈整理. Do not update daily
port 3000 or exercise 滚铁环.

| ID | Owner | Dependency | Observable acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| IO1 | Console | Existing catalog and binding contracts | Clicking a node exposes field-level input sources, required/type information and output schema/data; missing data is explicit | Passed | Independent browser checks on d615aaa6e; Any declarations remain distinct from object declarations |
| DBG1 | Server + console | Existing step-test admission contract | A sample or previous result can test only the selected node; upstream execution is never silently replayed | Passed | Python d7e5c486 and Output 8763b013: test mode, one target execution row each, zero cost |
| DBG2 | Console | DBG1 | Progress, result, errors and duration are visible; switching nodes does not mix test state | Passed | Browser A-B-A retains the run; Python f57d9956 fails visibly; component tests cover pending, cancellation and failed restore |
| SAFE1 | Server + QA | DBG1 | Permissions, invalid input and unavailable upstream samples refuse clearly; write/model effects are explained | Passed | Invalid JSON and field types create zero runs; isolated PostgreSQL refusal/budget/grant tests pass |
| UAT1 | Lead + QA | IO1, DBG1, DBG2, SAFE1 | Isolated clone opens 试玩反馈整理 and completes a real node test; source and published versions in daily deployment remain unchanged | Passed for isolated preview | Three synthetic test runs only; revision 38, published version 680e5b39 and graph SHA da6d45ef unchanged |

Scope: reuse existing workflow node catalog, binding selection, test-run service,
editor store and run result components. No new production node kind, new engine,
workflow publication, automatic upstream rerun or large canvas redesign.

Verification: focused regression files locally; remote CI/CodeQL for the exact
candidate; independent diff review and actual browser UAT against isolated data.
Record final build, pass/fail/blocked cases, screenshots and remaining limits in
the delivery report. No business approvals or external game creation.

Evidence: `D:/aispace/deliveries/workflow-node-debug-v1-20261209/qa-acceptance.md`,
the sanitized execution receipts and screenshots beside it, and its
`docs/qa/editor-node-debug-regressions.md` incident record. Core browser cases ran
on 5a5fb68b8; d615aaa6e independently verified the final declared-type display.
Final image identity and exact-commit remote checks belong to the delivery report.
This acceptance covers the isolated preview, not publication to daily port 3000.
The real AI provider is intentionally not called in browser UAT; model budgets
and authority are checked through focused service tests and the UI cost notice.
No overall editor rewrite is needed: the changes reuse the existing dispatcher,
binding model, resource authority and query/store lifecycle.
