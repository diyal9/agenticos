# Node editor loop v2 acceptance

Scope: the workflow editor only. Base `4e829d89003a45cf855d2be122eeeccf5633df55`.
Preview: frontend `127.0.0.1:13130`, API `127.0.0.1:18130`; dedicated cloned
database and cache. Daily port 3000 is excluded. No rolling-hoop business runs.

Use the existing **试玩反馈整理** workflow with clearly synthetic notes. Restore
the authored graph content and retain the same published version after testing.
No model-provider call or human usability study is implied by Python/Output UAT.

| Case | Expected behavior | Result | Evidence |
| --- | --- | --- | --- |
| V2-01 | Open from workflow management; all four cards are visible and readable | Pending | Browser UAT |
| V2-02 | Compact/expanded editing retains the same input, run and results | Pending | Browser UAT |
| V2-03 | Edit notes and plan independently; long input leaves Run visible | Pending | Browser UAT |
| V2-04 | Invalid field JSON prevents admission, retains other edits and survives refresh | Pending | Browser UAT |
| V2-05 | A real missing-input Python failure can be corrected and rerun | Pending | Browser UAT |
| V2-06 | Markdown preview and raw JSON describe the same actual execution | Pending | Browser UAT |
| V2-07 | Ten strict tests do not evict the full-run sample; refresh reads without submitting | Pending | Browser UAT |
| V2-08 | Node configuration changes mark prior results historical; layout alone does not | Pending | Browser UAT |
| V2-09 | Account/tenant changes and revoked history cannot restore unauthorized content | Pending | Focused hook/component tests |
| V2-10 | Restore original graph and published version; retain only synthetic test runs | Pending | Graph digest and run receipts |

The lead owns integration and independent browser acceptance. Default collaboration
agents covered console implementation, sample/session behavior and cross-review;
the client does not expose the repository's named role dispatcher.

The existing Windows i18n guard treats `\\dev\\` paths as product paths because it
filters `/dev/`. Check the candidate in a read-only Linux container as well;
do not translate unrelated development playgrounds to silence that platform issue.

Refactor decision: share the existing node workspace and native strict test API.
Keep historical/read-only dialogs and the legacy upstream-assisted API separate.
No new execution engine, migration or changes to daily deployment are required.
