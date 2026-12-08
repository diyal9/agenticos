# Upstream workbench integration acceptance

The candidate integrates upstream `cc3a4f9de` into the project-first workbench.
The baseline is `5a78065d8`. Full remote CI and CodeQL run through PR #2 in
`diyal9/agenticos`. A successful focused check does not close the full CI gate.

## Browser acceptance

Candidate `e451650f8` combines upstream and the unified sidebar. It was exercised
through the workflow directory on isolated ports 13086 and 13087, then on daily
port 3000 using the same frontend and backend images.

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
component and backend tests. The shared-port acceptance passed after deployment
coordination. Two temporary discussion threads were removed. These changes do
not require a structural refactor.

## Long chat geometry regression

Remote E2E exposed a composer moving below the viewport after history or an
inline question arrived. Reproduction on the production candidate used seven
persisted fixture messages and a 1280×900 viewport. The composer started at
`y=3783.5`, and the transcript had grown to 3866.5 pixels high.

The chat page wrapper lacked a flex column and a minimum-height constraint.
Adding these constraints to the live DOM moved the composer to `y=718` and
bounded the transcript to 801 pixels, within the same viewport. The source fix
applies these classes to that wrapper. Existing inline-question and responsive
workspace E2E cases remain the regression checks. Long voice captions, responsive
workspace docking and viewport containment passed on the source build. The question fixture must wait for its general chat
scope label before capturing baseline geometry. This label arrives with the
conversation ownership query and occupies 29 pixels. The full CI criterion
remains open until the final revision completes its remote checks.

The conversation expansion button also needs an explicit accessible action name.
Its visible title alone gave it the generic conversation-list name, causing the
persisted-message E2E to miss the expansion control. The source now provides the
translated expansion label through `aria-label`.

## Final integration regressions

Mobile workflow cards now wrap their footer actions and preserve 44-pixel touch
targets. Both populated and empty canvases retain the add-step onboarding anchor.
The 320-pixel browser case passed against the production frontend image. Daily
port 3000 was updated to that image and the original workflow's quick editor,
edge insertion, initial framing and hand/zoom controls passed again. Undo and
reload restored the same four-node, three-edge draft digest and version 6.

The publish journey used a broad detail-page URL matcher that accepted
`/workflows/manage`. A CI trace showed the actual publish returning 200 while
the test waited on a URL containing `manage`. The test now derives the workflow
ID from its creation response and waits for that editor before publishing. Its
complete publish, phone run, output replay and cleanup passed in an isolated
organization.

The complete backend run passed every test but exposed earlier fork coverage
gaps in project milestones and Workbench nodes. Focused regression tests now
exercise tenant authority, frozen deliverables, idempotent execution, external
receipt verification and approval/run filtering. HTTP effects use MockTransport
and database effects use isolated fixtures. Coverage thresholds and production
behavior remain unchanged. Combining the four original CI coverage databases
with these focused regressions covers all 143,273 statements and 39,556 branches
across 1,501 platform modules. Final remote CI still determines acceptance.

The next remote run exposed a teardown leak in a new Workbench test fixture.
Mixing `patch.object` and the shared pytest `monkeypatch` on `context.current`
restored a stale mock after the fixture exited. One patch stack now owns that
attribute, and a teardown sentinel exercises a fresh real dispatch context.
The old fixture reproduced downstream table-trigger and model-step failures;
the repaired fixture passed the same sequence without runtime changes.

The mobile Python editor journey now taps a node, opens its quick editor and
selects the full editor explicitly. A mouse double-click could have its second
click intercepted by the new quick editor at phone width. The original script
and character-placement assertions remain in the test.
