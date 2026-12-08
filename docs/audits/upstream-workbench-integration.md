# Upstream workbench integration acceptance

The candidate integrates upstream `cc3a4f9de` into the project-first workbench.
The baseline is `5a78065d8`. Full remote CI and CodeQL run through PR #2 in
`diyal9/agenticos`. A successful focused check does not close the full CI gate.

## Browser acceptance

Candidate `9253ef3a2` was exercised through the workflow directory on isolated
ports 13086 and 13087 using its actual production frontend and backend images.
The shared daily port was concurrently updated by the sidebar development task.

| Case | Observed result |
| --- | --- |
| Open Playtest feedback from the workflow directory | All four nodes fit at 1440×900 and 1920×935 |
| Click a node | Right-side quick editor opens with the existing configuration |
| Insert a step on the model-to-script edge | New node and both replacement edges persist |
| Undo insertion and reload | Original graph digest and published version 6 retained |
| Select hand and drag with the left button | Viewport moves and survives reload |
| Switch to selection | Drag selects nodes without moving the viewport |
| Change zoom, use actual size and fit | Zoom and refresh restoration behave correctly |
| Open an empty Python Actions node | First function binding can be added |
| Open Architect | One approval shield and its working menu |
| Inspect command palette and workflow card | One API documentation action and one readable publication state |

No model or game execution was started. Invitations were checked through focused
component and backend tests. A final shared-port acceptance remains pending
deployment coordination. These changes do not require a structural refactor.

## Long chat geometry regression

Remote E2E exposed a composer moving below the viewport after history or an
inline question arrived. Reproduction on the production candidate used seven
persisted fixture messages and a 1280×900 viewport. The composer started at
`y=3783.5`, and the transcript had grown to 3866.5 pixels high.

The chat page wrapper lacked a flex column and a minimum-height constraint.
Adding these constraints to the live DOM moved the composer to `y=718` and
bounded the transcript to 801 pixels, within the same viewport. The source fix
applies these classes to that wrapper. Existing inline-question and responsive
workspace E2E cases remain the regression checks. Final source-build E2E must
confirm this fix before the CI criterion is accepted.

The conversation expansion button also needs an explicit accessible action name.
Its visible title alone gave it the generic conversation-list name, causing the
persisted-message E2E to miss the expansion control. The source now provides the
translated expansion label through `aria-label`.
