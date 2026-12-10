# Node editing and debugging polish

Software authoring UI. Approved 2026-12-11. Base: 2bda36adb94f20bb9d5522f5b44de2fe817956ee.
Scope: the right-side node workspace, both compact and expanded; no runtime, API,
authority, persistence schema, queue, project task or conversation changes.
Use the existing 13180/18180 isolated environment. Daily 3000 is protected.

Design: existing product tokens, 4px spacing scale, quiet neutral surfaces, one
primary action per action area, keyboard-visible focus and stable panel positions.
No landing-page hero or decorative motion is appropriate in this working editor.

| ID | Owner | Criterion | Status | Evidence |
| --- | --- | --- | --- | --- |
| NP-01 | lead | Fixed header, clear tabs, save state and reachable input/debug navigation | implementing | |
| NP-02 | console | Results prioritize output or error; input/configuration repair paths preserve samples | implementing | |
| NP-03 | QA/lead | Quick/expanded switching and refresh retain input/result without duplicate starts | pending | |
| NP-04 | QA/lead | Feedback workflow Python node: edit, intentional error, fix, retry and restore | pending | |
| NP-05 | lead | Focused checks plus exact-source CI/CodeQL; isolated preview; daily unchanged | pending | |

Runtime must reuse the immutable daily 82cf API/worker image. Verify failure and
success through the actual workflow editor and native single-step endpoint. Use
only synthetic input in the cloned Feedback workflow. Restore its original code
and bindings after acceptance; never publish the intentional error. This is node
editing/debugging acceptance, not a business acceptance of the full model workflow.


## Experience feedback and daily rollout

The user subsequently approved tighter configuration/property layouts, a usable
script editor (line numbers, horizontal scrolling, wrapping and focus mode),
consistent right-panel controls and matching editor header actions. Desktop
controls use32–36px visual height; phone main actions remain44px. Editing and
execution must retain the same state, autosave, authority and runtime mechanisms.

The user also explicitly authorized merging the finished editor changes into the
daily3000 line, updating that workbench, then closing redundant chat-owned PRs,
removing their short-lived branches and stopping13180. Keep data volumes and rollback
material. The actual daily baseline is still frontend18172/API+worker82cf; do not
include the isolated project-workspace-v5 candidate or abandoned749 template history.

Prepare a dedicated codex/workbench-daily target from actual18172 if absent,
retarget the consolidated editor PR to it, and require reviewed green exact-source
CI/CodeQL and isolated browser evidence before the squash and frontend-only switch.
Retain the prior frontend image and compose chain as an immutable rollback. Verify
the real daily Workflow menu and Feedback node workspace after switching. API,
worker, database, Langfuse/Vault/Workbench configuration and13170 stay intact.
