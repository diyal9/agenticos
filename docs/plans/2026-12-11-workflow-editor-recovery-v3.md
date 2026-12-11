# Workflow editor recovery v3

Base: runtime 25ad6e69b81644d6ea5ca37bdc1f6a285366677d; target codex/workbench-daily e7dc86729c93bd6b770d04a49f28378a016c3b36 has an identical tree, matching daily 3000. User approved only the three editor improvements below; isolated preview only, no deployment to 3000. No backend or execution mechanism change.

| ID | Owner | Dependencies | Observable acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| E1 | Console | Authorized native run diagnostics | Failure reason visible without expanding details; no guessed source line | implemented; isolated UAT pending | NodeDebugResult |
| E2 | Console | Existing native step admission | One click retries current saved config with recorded actual input; separate input edit; no duplicate request or automatic execution | implemented; isolated UAT pending | NodeDebugForm / Result |
| E3 | Console | Scoped tab session storage | Refresh restores node, tab and expanded state; same run result; zero POST; stale node and account/tenant separation safe | implemented; isolated UAT pending | useWorkflowEditorPosition |
| QA | QA | E1–E3 isolated build | Play feedback workflow private copy: edit, fail, fix, retry, refresh; 1024/390 and adjacent refusal paths | final same-source isolated UAT pending | exact-source browser verification required |

Implementation retains existing request validation, budget/permissions, autosave refusal, uncertainty guard and run-reading authorization. Position contains only node id, tab and expanded boolean. Temporary inputs/results remain under the existing debug session contract. No sample library or broad layout redesign.

Focused verification (real Node 22.23.5): 203 editor and canvas regression cases passed after the initial-state repair; new position hook 100% statements/functions/lines and 98.30% branches; changed-file ESLint and i18n guard passed; catalog 121 tests passed after translating both new button labels in all supported locales. TypeScript tsc --noEmit completed with exit code 0 under real Node. Earlier Bun shim diagnostics were a check-environment failure, not a product defect.
