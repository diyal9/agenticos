# Project workspace daily integration · 2026-12-11

The user accepted13170 and authorized integration and update of3000. The separately coordinated editor/sidebar chat also received explicit authorization to include its accepted sidebar/More menu. This is one combined local daily update, after successful full CI, CodeQL, migration preflight and the requested IAB verification. Do not weaken or bypass a gate.

Base: actual daily frontend b5a8d06ab, squash/mainline a769b1f7da33f80699bcdc91814a8c6bca617bb7; actual API/worker82cfba163, with identical backend runtime to a769. Target codex/workbench-daily. Source task UI/runtime ae049296c plus docs47f9c1f4; apply only749df620..47f9c1f4 differences, never merge inherited withdrawn team-template history. Sidebar source6677fca40 adds visual polish and four management groups under More; preserve all authority and editor behavior. A subsequent navigation-only E2E fixture correction will be included when delivered.

| ID | Owner | Dependency | Acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| D1 | Lead/Console | a769 baseline | only accepted task workspace/sidebar delta; current editor and unrelated runtime retained | integrated; checks running | scoped three-way patches; independent frontend/backend trace; workbook suggestions/history retained |
| D2 | Backend/Lead | D1 | 0422_project_task_workspaces directly after0421_project_archive; no0422 old templates, no historical inference; clone upgrade/check/down/up and old-row hashes preserved | passed clone round trip |560 migrations single head; upgrade/check/down/up/check passed, old task board/record hashes unchanged and 38 protected services unchanged |
| D3 | Engineers/QA | D1–2 | focused tests, type/lint/build and independent diff review; no whole local suite | running | new private test DB/network and separate frontend build container |
| D4 | Lead | D3 | exact unified SHA full CI/CodeQL, checked-source proof, no open scan alerts | pending | known inherited orjson3.13.0 audit blocker has no fixed version; no lock/ignore change |
| D5 | Lead/QA | D2–4 | same-source preflight and3000 update preserving original compose/env/Vault/media and other previews; backup/rollback ready | blocked on gates | new13210/18210 preflight uses a daily clone,13170 remains unchanged |
| D6 | QA/Lead | D5 | right IAB ordinary chat + project task send/find + live workflow/properties/output/draft/narrow; original editor/More retained | not run on final daily |13170 source acceptance remains evidence only for its own build |

Shared dirty D:/aispace/agenticos and other chats' pending company access/Langfuse full-I/O changes are excluded. New worktree under Codex worktrees owns only this integration. Root is the single writer for changelog, workbook and shared plan; backend owns migration and isolated focused testing; console owns frontend checks; QA reviews independently.

Migration preflight database: agenticos_project_workspace_daily_20261211. No release image may point at this clone in3000. No real business approval, F9 or rolling-hoop milestone may be advanced. Formal runtime input remains unavailable through the old API; node execution events do not establish complete model/tool tracing or Langfuse graph acceptance. Existing LF/Vault/proxy environment stays unchanged on any later authorized switch.

Publishing is not complete until all required gates pass. If the inherited dependency security audit remains red without an upstream fix, retain the tested candidate and13170, keep3000 unchanged, and report the exact failure and official advisory rather than relabeling partial checks as green. No Feishu writes.

Independent review found and repaired cross-page search (QA-1): server search/status filters precede pagination, client query identity includes filters, project/filter changes reset page0, and pending searches keep the input mounted/focused. The new 53-task real PostgreSQL regression and HTTP validation passed; workspace suite19 passed with task_workspace152 statements/54 branches100%. Frontend search/focus regressions22 passed. Final type/lint/build and remaining guards are running; these are not claimed as completed.
