# Node workspace on short phone viewports

2026-12-11. Scope: node-editor UI only; no runtime or execution changes.

Observed invariant: at 390x700, expanding recorded run metadata must leave a
scrollable result and keep the repair/retry buttons within the visible viewport.

Real browser evidence on 4eafb9ba9: the canvas-contained panel began at y292 and
was only391px high. Expanded metadata consumed173.5px; the output viewport fell
to32px and footer bottom reached740px, beyond the700px viewport. Events and state
were correct: the summary opened and the same run remained selected. The root
cause was absolute positioning inside the short canvas, not polling or execution.

Fix: below the existing medium breakpoint, the same mounted node workspace uses
a fixed inset sheet. Desktop still docks to the canvas. Close restores the canvas;
no duplicated editor, input, execution hook or session is introduced. Existing
product tokens and controls are retained. Verify390x700 with metadata expanded,
output scrolling, same input/result across expand and refresh, and zero automatic
starts. Runtime image remains the immutable daily82cf API/worker image.

Retest evidence is recorded with the final immutable candidate in the isolated
node-editor-debug-polish acceptance report. A broad editor refactor is unnecessary;
this defect comes from one responsive positioning constraint.

The later script-toolbar review found 32px phone buttons separated by only 2px. Their expanded touch rings could overlap, so the toolbar now uses actual 44px buttons on phone and coarse-pointer layouts. The inspector preparation action also stays at the start of its footer, away from the default floating-assistant corner. Retest uses real computed dimensions and pointer activation; shared global controls and execution handlers are unchanged.
