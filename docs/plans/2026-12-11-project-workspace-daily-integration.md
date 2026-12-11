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

The target advanced to73ce1cf after the separately authorized sidebar-only update; the candidate retains that tree and the existing editor. The first full unified run on6232130ba passed CodeQL, production build, frontend lint and three backend shards. CI exposed missing translations in six strict catalogs, a milestone response fixture without can_start, domain-error rendering caught by the API-error guard, and obsolete project chat E2E entry points. These were repaired without skipping checks: catalog121, node/API-error80 and backend contract4 tests passed locally; ESLint and Playwright discovery passed. Independent review also required the task-create E2E response wait to allow the normal401 refresh retry. A new exact-source full run remains required. The inherited orjson audit is still unresolved and does not authorize a project deployment. The current3000 sidebar update was performed separately; this project candidate has not been deployed there.


The complete a331 run passed all four backend shards, all four frontend shards, all four E2E shards, production build, both lint jobs, docs, CodeQL and project-file acceptance. Aggregate coverage exposed one unexercised HTTP task-workflow route and incomplete project UI paths. A real PostgreSQL HTTP regression now exercises admission, repeated-request identity and stable task/project/conversation links; task status stays planned. Focused frontend batches passed62,42,28 and123 cases, respectively. Existing CI reports plus these focused reports predict all1988 modules at100% statements/functions/lines and97.52% branches; this is a report-only precheck, not a new-SHA CI pass. The only production closeout change removes an unreachable keyboard-tab guard after an index bounded by a fixed nonempty tuple; permission guards and hook implementations remain unchanged. The exact next commit must run the full gates again. The isolated IAB acceptance also confirmed a fresh ordinary chat has no project association. Daily database backup and image/config rollback preparation are complete; no project migration or service update has been applied to3000. A release-criteria question concerning only the four inherited orjson advisories is pending with the user; urgency is not an automatic exception.


## Security remediation handoff · 2026-12-11

The user explicitly authorized this editor/sidebar chat to fix the four orjson
findings, run the complete final checks, merge PR23 into codex/workbench-daily and
update daily3000 while preserving the accepted menu and workflow editor. The
project chat froze all writes/deployment and handed over clean d4be7c34cf.
There is no security exception. Preserve13210 and13170 until same-source rollout
and acceptance complete.

Current upstream orjson3.13.0 remains affected. Trail of Bits provides the official
meteorjson3.13 compatibility fork, documented at
https://blog.trailofbits.com/2026/12/10/unpatched-critical-vulnerabilities-in-orjson/ .
Use its orjson compatibility extra and exclude the original distribution, then
verify fresh processes, actual Mirage/Chroma imports and deserialization/encoding
regressions. No custom package shim or fake version is acceptable. Confirm the
exported audit input and installed runtime both exclude the vulnerable package.
The maintenance window ends2027-05-31; track a long-term migration before expiry.

The final source needs a new complete CI/CodeQL run and new dependency-aware API
and worker images. Old source-overlay images do not prove this fix. Revalidate
the single0422 project migration on a fresh clone and take a fresh daily backup
before upgrade. All pre-existing environment/Vault/proxy/configuration and other
preview services must remain intact. Final acceptance must include menu, editor
and project-task execution/outputs, with no rolling-hoop business approval.
