# Node editor loop v2

Base: `4e829d89003a45cf855d2be122eeeccf5633df55`.

Deliver only to isolated frontend 13130 / API 18130. Never deploy this feature to
daily port 3000 or exercise the rolling-hoop project. Use 试玩反馈整理 to verify
the full editing, testing, failure repair and refresh-recovery journey.

| ID | Owner | Dependency | Observable acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| S1 | Samples | Existing authorized run history | Ten single-node tests and a reload do not lose selected samples, input or the relevant result; origins are visible and recovery executes no handler | Browser pass | Acceptance V2-04, V2-07, V2-09 |
| W1 | Workspace | S1 interface | Quick and expanded views share configuration, test input, run identity and results; only the selected handler executes in either view | Browser pass | Acceptance V2-02 |
| W2 | Workspace | W1 | At 1440x900 and 1920x1080 the short flow is readable, editing space can expand and run/stop stays visible with long input | Browser and focused pass | Acceptance V2-01, V2-03 |
| D1 | Debug | S1, W1 | Edit known input fields without rewriting the outer JSON object; preserve advanced JSON; actionable localized field errors retain other values | Browser pass after UAT repairs | Acceptance V2-03 to V2-05 |
| D2 | Debug | D1 | Markdown results are readable with raw JSON available; prior-configuration results are visibly historical, with run/source context | Browser pass | Acceptance V2-06, V2-08 |
| QA1 | Lead | All | Actual browser edits Python, tests success, repairs a failure, verifies output and refresh restoration, then restores the authored graph | Browser pass; final remote gates pending | Acceptance V2-10 |

Use existing resource authority, native single-handler admission, budgets and
cancellation. Do not add an execution engine or silently run upstream steps.
Sample selection must distinguish authored bindings, mapped samples and manual
test overrides, preserving false, zero, null and empty strings. Restore the graph
content and published version after UAT; keep only clearly synthetic test runs.

Validation: focused regression tests and relevant lint/type/i18n checks locally,
exact-commit remote checks, source review and actual isolated browser evidence.
The isolated acceptance does not claim a three-person usability study has run.

Runtime preview candidate: `f930954ee20f909cfe60d839d87db1f53ca444cb`.
See [the acceptance record](node-editor-loop-v2-acceptance.md) for observations,
run identities, repaired defects, verification limits and final gate state.
