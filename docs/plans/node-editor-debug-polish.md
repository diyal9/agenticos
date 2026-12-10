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
