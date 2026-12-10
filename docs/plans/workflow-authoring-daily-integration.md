# Workflow authoring integration for the daily branch

Approved 2026-12-10: integrate only the accepted workflow construction portion.
Base: 18172ae3ceaab2c3ef990795e958f52e04a2b559 (`codex/sidebar-ui-daily-integration`).
Source: 30b62910acfe5fd3b3ce6ec586d4f61e0df5aff4, previously isolated and fully green.
Target candidate: `codex/workflow-authoring-daily-integration`.
No service switch at port 3000 is included in this assignment.

| ID  | Owner   | Dependencies | Criterion                                                                                                                                          | Status                | Evidence                                                                                                                                 |
| --- | ------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A   | backend | base         | Template API, authority and immutable/private snapshots retained; migration 0422 follows 0421 project archive with one head                        | focused checks passed | Backend 73 passed / 15 inapplicable NULL cases skipped; frontend 195 passed; ESLint/Prettier/tsc/Ruff/ty passed; independent diff review |
| B   | console | base         | Workflows opens construction; template save/update/archive/restore; retain current sidebar, Workshop, responsive search/filter and old launch URLs | focused checks passed | Backend 73 passed / 15 inapplicable NULL cases skipped; frontend 195 passed; ESLint/Prettier/tsc/Ruff/ty passed; independent diff review |
| C   | lead    | A/B          | Only construction feature, locales and docs included; no new conversation execution dock or native project task listing                            | focused checks passed | Backend 73 passed / 15 inapplicable NULL cases skipped; frontend 195 passed; ESLint/Prettier/tsc/Ruff/ty passed; independent diff review |
| D   | QA/lead | A–C          | Focused checks, isolated real-entry UAT and exact-SHA full CI/CodeQL                                                                               | pending               |                                                                                                                                          |
| E   | lead    | D            | Integrate the verified construction-only candidate into the confirmed daily branch, preserving daily services                                      | pending               |                                                                                                                                          |

Do not change the shared dirty checkout. Do not import project-run ownership,
socket/facade changes, chat dock or project-native task API from the source.
Do not modify daily services, database or the accepted 13150 preview.

Editor and node-debug source files already match ca8300963 in the daily baseline; their implementation is retained. Actual isolated catalog/template UAT and final exact-SHA gates are recorded in the external acceptance report before the target branch moves.
