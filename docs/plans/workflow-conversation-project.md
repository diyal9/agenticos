# Workflow authoring, conversation execution and project ownership

Approved scope (2026-12-10). Base: ca830096371e2d9082ac8854717022013adcad43.
This candidate is isolated only. Do not update port 3000 or run the hoop project.

The workflow menu owns definitions, versions, templates and technical debugging.
Conversations own interaction with an execution; projects collect their executions.
All execution surfaces reference the same native run, not a second task state machine.

| ID | Owner | Dependencies | Observable criterion | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| A1 | backend | none | Chat launch derives project from authorized conversation; ordinary chat stays unscoped; tenant and project permissions enforced | implementing | |
| A2 | backend | A1 | Project listing includes formal roots and grouped children, excludes draft and step tests | implementing | |
| B1 | console | A1 | Each conversation card opens its exact execution in the right panel with status, pending action and output; full details remain accessible | implementing | |
| B2 | lead | A2 | Project current view puts actionable runs before ongoing work; terminal runs live in history; authorized source conversation reachable | planned | |
| C1 | lead | B1 | Workflow menu defaults to design directory; manual/form launch and legacy run URLs stay available | planned | |
| D1 | templates | none | Published flow can become an organization template with immutable revisions, update/archive and independent draft instantiation | implementing | |
| E1 | lead / QA | A–D | Isolated browser journeys with playtest feedback and synthetic approval project; refresh/reconnect creates zero extra runs; project A/B isolation | planned | |

## Acceptance and evidence

- Launch from ordinary chat and project A/B: persisted ownership and visible listings match.
- Reload or reconnect: attach/GET only; run count unchanged.
- Two cards in one conversation: selecting either shows that run, including its output.
- Approval in one surface is reflected by the same run in the other surface.
- Tests in the editor remain available but do not enter formal project tasks.
- Root/child chain is grouped once, preserving native run identifiers.
- Manual-only workflows retain a discoverable start entry and all old detail URLs work.
- Template v1 instances remain unchanged after v2; archive hides new use by default;
  existing workflows keep their published version and draft.
- Record revision, environment, expected/observed outcome, evidence, defects/retests,
  gaps and refactor decision. Unit tests do not substitute for real browser UAT.

## Delivery constraints

Focused local checks only; full gates run in CI for the candidate SHA.
Use a separately cloned database, guarded schedules and dedicated cache/ports.
Existing editor v2 preview and daily deployment must remain intact.
