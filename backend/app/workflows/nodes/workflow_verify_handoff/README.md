# Verify a workflow handoff

`workflow.verify_handoff` v1 runs inside a workflow called through a workflow step. Bind the incoming JSON object to `packet` and select the required caller with `caller_workflow_id`. Without a predecessor, the packet must equal that caller run's original input. With `predecessor_workflow_id`, it must equal `output.structured.packet` of exactly one successful sibling call to the selected workflow.

The node reads the current organization's stored run and parent-step links. It returns the checked packet, `parent_run_id`, `parent_workflow_version_id`, `predecessor_run_id` and `predecessor_workflow_version_id`. Predecessor fields are null when checking the caller input. A run without a stored version has a null version ID. Unlinked runs, missing or ambiguous history and unequal packets fail with the non-bypassable `WORKFLOW_HANDOFF_UNVERIFIED` error. Repeating a check writes no data.
