# Daily consolidation and project acceptance

Base: `acdc72153c07c98ceb3b65e4b9b9a8918368cec3`. The user authorizes checking remaining PRs, retaining the daily side of conflicting changes, consolidating development environments and pushing the resulting source. Existing menu and workflow editor behavior must remain intact. Production changes require successful applicable CI and CodeQL; no security exception.

| ID | Owner | Dependencies | Observable criterion | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| P1 | Lead / independent QA | Existing PRs | Identify remaining diff, conflicts and acceptance gates; do not reintroduce obsolete migrations | Done | PR19 superseded; PR10 intentionally unshipped; both closed without merging |
| P2 | Lead | Daily runtime | Create private synthetic project/task, send actual chat, run native workflow and inspect node properties/output/events, reload and find same task | PASS | Daily IAB and API identity/event corroboration; only synthetic data |
| P3 | Lead / independent QA | P2 | Reproduce and narrowly repair discovered defects; rerun affected paths | No repair required | No reproducible blocking defect in the exercised paths; no runtime change |
| P4 | Lead / backend engineer | P2 and protected dependency inventory | Retire obsolete AgenticOS preview containers and clean worktrees while preserving daily dependencies, data and uncommitted source | Done | 94 containers and56 images retired;23 old workspaces retired; private recovery archives retained |
| P5 | Lead | P1–P4 | Push reviewed unified source and record exact checks/runtime/protection results | Final PR provenance | The final PR records checked source and merge SHA; application code remains the daily baseline |

PR19 is superseded by PR23 and carries withdrawn templates and a duplicate migration chain; close it instead of merging that old parent history. PR10 has genuinely unshipped Langfuse content/context changes and the explicit complete-graph gate remains unpassed. Excluding it must not be described as merging or accepting it. Preserve its source/evidence outside the active release.

UAT uses one new private project and a synthetic manual/approval/Python/output workflow. Its approval is exclusively a test confirmation, not a real business decision. Do not touch F9, rolling-hoop approvals, original workflow graphs or published versions. Model/tool full-graph acceptance is separate from native node event tracing. Retain an explicit not-run result for evidence unavailable from the native API.

No broad application refactor is planned. The cleanup must verify resolved workspace paths and preserve dirty work before removing any checkout. Volumes and user databases are not deleted as an incidental consequence of container cleanup.

## Tested daily build and actual acceptance

Frontend source `57c5b1500ba674caf9780f02572d87b4fca5e0f5`, image `sha256:da8e912ba7edfb564b69c86b8efb06477c74bf8c774b57a645cfde19bc173c42`; API/worker source `25ad6e69b81644d6ea5ca37bdc1f6a285366677d`, image `sha256:615526bf9b6a712fad407d6d99fbe511eefea27ead67fb5a882fae2f041967b3`. Both versions were already delivered with successful full CI and CodeQL. This consolidation retains their application code and does not restart daily services for a documentation change.

The lead used the right-side built-in browser against daily3000. It created one private synthetic project/task, sent a real message and received the expected response, then started a published four-node manual/approval/Python/output workflow. The browser observed waiting approval and, after confirming only the synthetic test instruction, completion without reloading. Node configuration/bindings, recorded output and actual dispatch/completion events were inspected. Refresh, task-list search/reopen, progress-table-to-same-task navigation and history-result-to-same-run output all passed. The task remained planned after the successful run. Its workspace still has exactly one linked run after repeated refreshes.

At1440px and390px the draft survived in-page panel changes and resizing;390px had equal document/client width. The test draft was cleared and the temporary viewport reset. More navigation and the original Feedback workflow editor were read-only checked; its draft revision38 and published version `680e5b39-cb86-43b6-8bf3-4f09bbaf650c` remained unchanged. Browser error logs were empty at the check point.

Evidence identities: private project `256d15d7-96b8-44d5-9b50-f1c66fd3b1d8`, task `4eabb135-5563-4dbb-a742-5c134c4d79df`, stable conversation `c16a26be-3a7e-4d88-9cb7-b50a9ed6edf6`, successful run `2dd68819-5995-4205-85a3-e7abfff04009`. Independent QA checked the source and API evidence: four logical nodes succeeded,12 sequential events include the normal approval resume, identities match, and daily container/image/start/environment hashes remain unchanged. QA did not claim an independent browser session.

Limits: the native API does not expose actual node inputs; bindings/configuration are not presented as actual inputs. The run stored no files, so attachment download was not tested. Native events are not a complete model/tool graph. In-page draft retention is not a claim that an unsent memory-only draft survives a full document reload. No original business workflow was executed or approved.

## Retirement boundaries

The original daily application, database, cache, local model and intake bridge stay. Port3118 serves a real stored project deliverable and is retained as a daily dependency. Twenty other-project containers are outside scope. A separately and subsequently authorized editor-v4 isolated environment/PR25 also stays; it is not merged into this daily consolidation.

All old container retirement uses exact identities and preserves useful writable-layer evidence first. No global prune, volume deletion, database drop or host-output deletion is used. The obsolete3101 static preview is retired while its HTML remains. A verified all-ref Git bundle plus hashed private WIP/config archives precede worktree/branch retirement. The two dirty original checkouts remain protected; their uncommitted work is not silently discarded or pushed. Obsolete remote branch heads are archived before pointer removal. `main` remains the upstream reference; `codex/workbench-daily` is the deployed integration branch.

Final cleanup receipts record93 obsolete app/check containers plus the3101 static preview removed;56 unreferenced old AgenticOS images retired while daily/rollback/v4/other-project images remain. Git removed22 old clean checkouts. One additional checkout's registration was removed but Windows left a broken dependency junction; its remaining files and empty directories were quarantined outside active worktrees instead of force-deleted. All23 old workspace paths are retired. The active daily/v4 trees and both protected WIP trees remain.

Thirty-six obsolete remote branches were atomically replaced with same-SHA archive tags before branch deletion;29 old local branch pointers were retired with bundle/tag recovery. The deployed integration branch, new isolated v4 branch, upstream reference and two WIP branches remain. These archive tags are not software releases and do not deploy their source. This record does not turn unaccepted Langfuse/F9 code into deployed functionality.

Local checks: independent source/API review, `git diff --check` and `python scripts/check_docs_i18n.py` passed. This is a repository-only evidence change: do not run unrelated whole application suites locally or fabricate a runtime revision bump. Successful prior application gates belong to sources57c/25ad; the final documentation PR's exact applicable checks are recorded separately.
