# Editor position recovery initial-state regression — 2026-12-11

## Workspace indicator verification — 2026-12-12 { #workspace-indicator-verification }

The isolated data-loop v4 acceptance screenshot initially captured the tab underline between Input/output and Debug while the split script/debug workspace was already visible. This was a transition frame, not evidence of persistent selection mismatch. Read `aria-selected`, the indicator's computed transform and width, and the active trigger's bounds on animation frames: Input/output and Debug aligned after approximately 233 ms and 243 ms, respectively, with three consecutive aligned frames before the final screenshot. No run was started during this read-only check. The transition image and frame trace were retained separately from the steady-state image.

The invariant is that the indicator converges to the selected tab and selection state agrees with the visible pane. Do not infer visual correctness from the configured transition duration or accept an immediate screenshot as settled evidence. A pre-existing What's New dialog blocked the first attempt; dismissing it through its real button repaired test preparation without a product change. No cross-module refactor or execution change was needed.

## Observed regression

The first full CI for editor recovery found ten failures across the existing workflow-node, canvas-note, canvas-toolbar and workflow-canvas tests. Mounting the canvas cleared an already selected node or edge group, a loop scope, and the associated resize controls. Focused editor-only tests had passed and did not cover a canvas opened with explicit navigation state.

## Invariant and cause

User action or explicit navigation state has priority over remembered view coordinates. The first implementation always wrote selection, scopePath and editingNodeId during restore, including when browser storage was absent, held a closed position or referred to a deleted node. The event chain was mount → restore effect → global editor selection/scope reset → missing selection ring/actions or loop canvas. This is an editor view-state defect; no execution or backend behavior is involved.

## Narrow repair

Apply a valid remembered node only to a pristine editor (no selected nodes/edges, expanded node, scope path or reveal target). With no usable memory, leave explicit store state alone; stale node memory becomes closed. Preserve read-only run inspection. An already mounted editor still clears its previous account/tenant view on authority changes. Do not change the existing canvas test expectations or execution mechanism.

## Verification

Focused regression scope: the four original canvas test files, new hook tests for explicit selection, edge selection, loop scope, reveal target and expanded inspection, plus existing node debug/quick editor suites. Results are recorded in the delivery artifact logs by the lead. New-source browser UAT remains pending until an exact build is supplied; previous-source UAT must not be reported as this source's acceptance.

Focused results on the repaired implementation: original workflow-node and canvas-note cases passed; canvas-toolbar/workflow-canvas 56 cases passed; the node debug and quick editor suites passed; the final hook batch passed all 19 cases. Hook coverage is 100% statements/functions/lines and 98.30% branches. Changed-hook ESLint passed. The earlier failed new remount fixture retained explicit store selection; it was corrected to perform store.load/seedGraph to model a real browser reload, without changing an existing canvas expectation. New-source browser acceptance remains pending.
