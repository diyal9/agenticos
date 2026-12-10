# Node editor loop v2 acceptance

Scope: the workflow editor only. Base `4e829d89003a45cf855d2be122eeeccf5633df55`.
Preview: frontend `127.0.0.1:13130`, API `127.0.0.1:18130`; dedicated cloned
database and cache. Daily port 3000 is excluded. No rolling-hoop business runs.

Use the existing **试玩反馈整理** workflow with clearly synthetic notes. Restore
the authored graph content and retain the same published version after testing.
No model-provider call or human usability study is implied by Python/Output UAT.

| Case | Expected behavior | Result | Evidence |
| --- | --- | --- | --- |
| V2-01 | Open from workflow management; all four cards are visible and readable | Pass | 1440x900 / 1920x1080, title ink 13.14px / 18px; shots 01, 19 |
| V2-02 | Compact/expanded editing retains the same input, run and results | Pass | Same DOM marker retained; actual strict run from expanded workspace; shots 03, 07, 22 |
| V2-03 | Edit notes and plan independently; long input leaves Run visible | Pass | Synthetic notes and plan edited separately; fixed footer inside viewport; shots 05, 11, 21 |
| V2-04 | Invalid field JSON prevents admission, retains other edits and survives refresh | Pass | Invalid plan draft recovered, notes unchanged, zero refresh POST; shots 04, 12, 21 |
| V2-05 | A real missing-input Python failure can be corrected and rerun | Pass | Run 7db99a17 failed on missing plan, 6c2ab75a succeeded after repair; shots 09, 10 |
| V2-06 | Markdown preview and raw JSON describe the same actual execution | Pass | Actual Python and Output handler output; shots 06, 07, 22, 24 |
| V2-07 | Ten strict tests do not evict the full-run sample; refresh reads without submitting | Pass | Selected full source 8c2e757d retained after tenth run 8285b321; source switching did not overwrite input; shot 13 |
| V2-08 | Node configuration changes mark prior results historical; layout alone does not | Pass | Drag/undo retained valid result; restoring code marked the old result historical in debug and I/O; shots 14-16 |
| V2-09 | Account/tenant changes and revoked history cannot restore unauthorized content | Pass in focused tests | Fresh metadata gate, rejected history, source refusal, stale POST/cancel responses and scopes covered; not a live account-switch UAT |
| V2-10 | Restore original graph and published version; retain only synthetic test runs | Pass | Draft revision 40 to 44; exact graph hash restored, published version 6 unchanged; 15 synthetic strict runs |

Runtime candidate: `f930954ee20f909cfe60d839d87db1f53ca444cb` on all three
healthy preview services. The initial comprehensive walkthrough used `1c4e330a1`;
the repaired candidate repeated input recovery, shared expanded execution, Python
and Output execution, and result recovery. Final runs:
`31a8f2d7-6937-4f2f-9879-030afbb6e807` and
`65c1879a-24a3-47d0-bc03-64a27639f3eb`.

All 15 receipts contain exactly one native handler with test mode and zero model
cost. Fourteen succeeded and one intentionally failed. No AI model handler ran.
Original graph SHA-256:
`da6d45ef7d7608b76c5af609bb984521705ea2ea7885559eac17d648dc563b8c`.
Published version ID remains `680e5b39-cb86-43b6-8bf3-4f09bbaf650c`.

Local evidence directory:
`C:/Users/Administrator/.codex/visualizations/2026/12/08/01a253ae-81ca-7261-a932-39d32201a25a/workflow-editor-loop-v2-20261210`.
It includes cropped screenshots, geometry, action timings, run receipts, before/
after digests, final-smoke and deployment receipts. Credentials and session tokens
are excluded.

UAT defects repaired: inferred binding fields no longer claim to be optional;
nullable text is editable as text even before a sample loads. Existing `null`
values retain their type until edited. The preview's frontend kept an old backend
connection after container recreation; restarting only that frontend resolved it,
and the deployment helper now waits for backend health first. The final repeated
journey returned no browser runtime errors or API 5xx responses.

Focused checks cover sample/session/read behavior (52), final input/debug behavior
(27), store regressions (104), and workspace behavior. TypeScript and official
image builds passed; catalog (121), Linux i18n and documentation checks passed.
Initial remote CodeQL passed. Remote coverage found remaining component branches;
test-only repairs now cover eight debug modules and three workspace modules with
100% statements/functions/lines, and 99.05% / 97.60% branches respectively. Two
browser specs now exercise the shared workspace instead of the removed editable
dialog. Final exact-commit checks are still pending, so this report does not yet
claim a green integrated CI candidate.

Remaining usability limits: selecting a later node hidden by the inspector requires
closing or panning the inspector first. Chaining a new Python debug result into an
Output debug run is explicit copy/paste; selecting a full-run sample never silently
mixes it with another test round. A three-person timed usability study and real
provider execution remain not run.

The lead owns integration and independent browser acceptance. Default collaboration
agents covered console implementation, sample/session behavior and cross-review;
the client does not expose the repository's named role dispatcher.

The existing Windows i18n guard treats `\\dev\\` paths as product paths because it
filters `/dev/`. Check the candidate in a read-only Linux container as well;
do not translate unrelated development playgrounds to silence that platform issue.

Refactor decision: share the existing node workspace and native strict test API.
Keep historical/read-only dialogs and the legacy upstream-assisted API separate.
No new execution engine, migration or changes to daily deployment are required.
