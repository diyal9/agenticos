# Sidebar visual polish

Software workbench; visual refinement only.

Base: a769b1f7da33f80699bcdc91814a8c6bca617bb7. User scope: typography, icons, surfaces and spacing, without structural changes. Daily3000 stays unchanged while the independent13200 frontend preview is reviewed.

| ID  | Owner   | Dependency | Acceptance                                                                             | Status      | Evidence                                                |
| --- | ------- | ---------- | -------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------- |
| SV1 | Console | Base       | Primary15px/22px,20px icons,44px rows; subordinate14px; quiet hover/selection          | Implemented | Sidebar visual classes                                  |
| SV2 | Lead    | SV1        | No navigation/order/permission/store/execution changes                                 | Passed      | Seven-file visual-only diff; navigation table untouched |
| SV3 | QA      | SV1        | Actual desktop/rail/mobile/dark checks and original Feedback entry; no business writes | In progress | Local acceptance report                                 |

No structural refactor is needed: the existing navigation components and handlers stay in place. No new onboarding or dashboard surface is introduced. No backend or schema changes.

## User-authorized More grouping follow-up

After reviewing the visual pass, the user requested moving Build and manage, Knowledge, Monitoring and Connections into More. This replaces the earlier no-structure constraint only for these four groups. The common/project/chat destinations and all execution mechanics stay in place. More opens one bounded panel; each group expands within it, including on phones. Preserve destination sets, permissions and personal hidden-entry recovery without duplicates. Parent and group state indicate the current location; onboarding can reveal its target behind More.

| ID | Owner | Dependency | Acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| SM1 | Console | SV1 | Four groups live inside More; links retain routes/authority | Implemented | Scoped frontend diff |
| SM2 | Console | SM1 | Active state, Escape/focus, rail/mobile and guided target reveal | Passed | 176 focused tests; focused lint; guided reveal regression |
| SM3 | QA | SM1, SM2 | Actual More to Feedback navigation and equivalent destinations; intercept non-auth writes | Pending | Independent browser evidence |

The initial visual UAT passed, but its read-only-account constraint failed: real theme-menu checks issued four preference PATCH requests across two runs. Current theme is light; the exact original preference was not captured. No workflow/project/chat business data or execution changed. Further UAT blocks non-auth writes rather than assuming theme changes are local.
