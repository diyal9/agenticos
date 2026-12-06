# Workflow journey verification { #workflow-journey-verification }

The local browser exercise starts in the catalog and uses a private test workflow with a Manual trigger and an Output step. It adds the step from the trigger port, checks the connection after reload, publishes the draft and runs the published version. The saved run output must equal the text entered in the step. Only the test workflow is archived and removed.

| Path | Failure reproduced or observed | Regression check |
| --- | --- | --- |
| Chat → new conversation | With no default agent, starting a new conversation could keep the one-time workflow selection. The selection is cleared on a fresh conversation or when opening a different thread. | The new composer has no workflow destination. An agent card opens a conversation addressed to its runnable agent. |
| Inbox → project sign-offs | Project sign-offs appeared on the home page while approvals appeared in the inbox. The inbox links straight to the workbench section when the member may read projects. | The link reaches the wait-for-sign-off panel. A reader without project access receives no link. |
| Published table start → open table | The published start panel looked up the table in the current draft. The panel reads the graph for the published version and uses its table for each trigger. | When a draft names another table, the public start overview still links to the published table. |
| Editor → Delete → Undo | The graph library emitted edge and node edits separately. The history recorder could also combine a fast add and delete in its debounce window. Keyboard deletion now uses one graph transaction and records its own history entry. | Add a connected step and delete it immediately. One undo restores both the step and its edge before publication. |
| Knowledge step → select a source | The picker used the empty list before the request finished and after a failure. It distinguishes loading, failure and an empty catalog. | Retry re-reads the list. A selected knowledge base opens in a new tab so the draft remains available. |
