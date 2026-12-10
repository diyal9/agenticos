# Workflow editor focus on the actual daily baseline

Approved 2026-12-11. Actual daily frontend: 18172ae3ceaab2c3ef990795e958f52e04a2b559.
API and worker stay at the existing 82cfba163 runtime. Base this branch on 18172,
not on the withdrawn 30b/d9e/749 candidates or project-task-workspace-v3.
No deployment to port 3000 is authorized by this assignment.

Withdraw old PR14 and preview builds 13150/13160; retain shared merged history,
databases and volumes. PR18 is a withdrawn deployment candidate, not reverted
from shared branches that other work already depends on.

| ID    | Owner           | Criterion                                                                                                                                                    | Status                | Evidence |
| ----- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | -------- |
| EF-01 | console/nav     | Workflow appears once under Build and manage; desktop, rail, phone, direct deep links and onboarding reveal the parent correctly                             | focused checks passed |          |
| EF-02 | console/catalog | Root opens definition editor catalog; active drafts and publications visible, archive hidden; search/filter/sort/pagination retained, no task/progress board | focused checks passed |          |
| EF-03 | lead            | Existing editor config, I/O, node/draft testing, save/refresh and publish remain; formal start is secondary                                                  | planned               |          |
| EF-04 | lead/QA         | Existing project workflow start, same native execution, pending/results/history stay accessible                                                              | planned               |          |
| EF-05 | lead/QA         | Existing ordinary-chat workflow mode and manual/form launch URLs remain without changing trigger protocols                                                   | planned               |          |
| EF-06 | console/catalog | Global /workflows/runs and per-definition native history are secondary links; do not combine AgentRun /runs with WorkflowRun                                 | focused checks passed |          |
| EF-07 | QA/lead         | Isolated real-entry verification on 13180/18180, targeted checks and exact-SHA applicable CI/CodeQL; no hoop business test or daily update                   | planned               |          |

Run placement: projects are the primary home of project execution; ordinary chat
keeps the current workflow mode for temporary interaction. Manual/form workflows
use their existing start pages and the editor's Start methods and links. Existing
native history covers scheduled/webhook and non-project runs. This version changes
navigation and presentation only: no workflow execution API, handlers, database,
queue, scheduler, ownership or task lifecycle changes. Built-in workflow templates
remain; do not import the abandoned team-template subsystem.

Review base: codex/workflow-editor-live-baseline-18172, fixed at actual frontend18172. This does not target or revert shared749. Backend runtime image is reused by immutable Docker ID from the current daily82cf image; no backend code is rebuilt.

Independent frozen-diff QA found no added P1/P2; navigation142 and catalog51 focused tests plus message contracts121 passed. After a mobile fixture bounds-type correction, final nonincremental TypeScript passed. Exact candidate UI-only UAT and CI remain open until the external acceptance report closes them.
