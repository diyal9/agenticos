# Workflow editor data and debugging loop v4

Base: daily frontend source `57c5b1500ba674caf9780f02572d87b4fca5e0f5`, mainline `acdc72153c07c98ceb3b65e4b9b9a8918368cec3` (identical trees); API/worker source `25ad6e69b81644d6ea5ca37bdc1f6a285366677d`.

User outcome: understand the sample and field bindings, repair a script and verify it with the same input without losing editing context. Delivery is an isolated preview only. Do not update daily 3000, backend execution, API contracts, dependencies or migrations.

| ID | Owner | Dependencies | Observable acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| V4-1 | Console engineer | Existing authorized run/sample reads | Shared sample provenance identifies historical run, mapping preview and actual submitted input; time/mode visible; selecting a source does not overwrite manual input; historical results remain marked after configuration changes | In progress | Pending |
| V4-2 | Console engineer | Existing graph bindings and schemas | Edit an individual argument binding without rewriting all args; source/type/example/status visible; missing/null/type errors distinguished and unknown contracts not asserted as valid; quick/expanded views share state | In progress | Pending |
| V4-3 | Console engineer | Existing save/debug/position guards | Expanded desktop script and debugging visible together; narrow viewport uses switching; upstream preview initially collapsed; preserve editing position; reliable diagnostic locations only; retries use current saved config with unchanged input | In progress | Pending |
| V4-4 | Lead | V4-1–3 | Focused local checks; exact-source CI and CodeQL; isolated frontend uses daily backend runtime; no daily deployment or engine changes | Pending | Pending |
| V4-5 | Independent QA | Isolated candidate | Use private unpublished copy of 试玩反馈整理; inspect sources, edit binding, induce/fix native Python failure, retry same input and refresh with zero automatic execution; original graph unchanged | Pending | Pending |

Frontend owner owns editor components, hooks/helpers, tests, locale catalogs and translation workbook. Lead owns this plan, public documentation, Git and isolated deployment. QA owns acceptance scripts/report and independently reviews the integrated candidate. Preserve existing menu/project features and scope/authentication/refusal/uncertain-submission guards.

No speculative runtime contracts: absent required/type metadata stays unknown. Existing session-tab isolation remains explicit; no cross-user persistence. Do not silently merge or replace edited samples. No AI/full-workflow or 滚铁环 business runs in acceptance.
