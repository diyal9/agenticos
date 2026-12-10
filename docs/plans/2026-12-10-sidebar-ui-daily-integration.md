# Daily sidebar UI integration

Approved scope: integrate accepted13140 UI into current3000, retain existing functions, deploy only after complete CI and CodeQL then verify in right IAB. Keep13140 unchanged.

Daily source proof: d2866746fab6b4a2b1acd481f1392f48c896ed4d plus the deployed workshop frontend snapshot. Full normalized-text comparison of snapshot against d286 identified exactly five files: en/zh messages, app-sidebar, workshop-menu and its test. Baseline captured as21f27d00f; no dirty shared-root source imported. Backend/worker stay82cf; no migrations, LF capture changes, node-debug or13150 candidate.

| ID | Owner | Dependency | Acceptance | Status |
| --- | --- | --- | --- | --- |
| I1 | Lead | baseline | preserve daily project/history/files/mobile and workshop source | verified baseline |
| I2 | Console | I1 | integrate13140 shared row/disclosure/gutter tokens, independent controls | implemented; independent review passed |
| I3 | QA | I2 | focused checks and independent source review | 49 focused, TSC, ESLint/format, i18n and production build passed |
| I4 | Lead | I3 | final exact SHA complete CI and CodeQL, including suites and coverage | pending |
| I5 | Lead | I4 | replace3000 frontend only; API/worker/db and13140 IDs unchanged | pending |
| I6 | Lead QA | I5 | IAB row alignment, root/child/actions, collapse reload/project return, workshop links | pending |

Deployment uses immutable rollback image and Compose service guard. No approvals, business/model calls, project creation or deletion needed. Public release/main merge is outside this local daily deployment. UI polish changes geometry, not navigation architecture; localized copy unchanged. Draft will be marked ready solely to run complete checks; skipped heavy jobs are not accepted as full evidence.

First complete CI48530029645 exposed the deployed workshop baseline missing3 nav keys in non-en/zh catalogs (five catalog assertions failed). Complete all8 existing non-en/zh locales without changing tests/checkers or Chinese/English labels, then rerun the complete exact-SHA gates. Other failures and coverage remain subject to final CI. Runtime and final UAT identity/results will be recorded in this chat delivery directory to keep runtime SHA fixed. No backend source changed from prior daily integration; compared with deployed82cf only two existing generated guide pages differ.
