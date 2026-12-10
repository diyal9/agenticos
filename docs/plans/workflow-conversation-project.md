# Workflow authoring, conversation execution and project ownership

Approved scope (2026-12-10). Base: ca830096371e2d9082ac8854717022013adcad43.
This candidate is isolated only. Do not update port 3000 or run the hoop project.

The workflow menu owns definitions, versions, templates and technical debugging.
Conversations own interaction with an execution; projects collect their executions.
All execution surfaces reference the same native run, not a second task state machine.

| ID | Owner | Dependencies | Observable criterion | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| A1 | backend | none | Chat launch derives project from authorized conversation; ordinary chat stays unscoped; tenant and project permissions enforced | passed focused checks and isolated UAT | Evidence report below |
| A2 | backend | A1 | Project listing includes formal roots and grouped children, excludes draft and step tests | passed focused checks and isolated UAT | Evidence report below |
| B1 | console | A1 | Each conversation card opens its exact execution in the right panel with status, pending action and output; full details remain accessible | passed focused checks and isolated UAT | Evidence report below |
| B2 | lead | A2 | Project current view puts actionable runs before ongoing work; terminal runs live in history; authorized source conversation reachable | passed isolated UAT; final CI pending | Evidence report below |
| C1 | lead | B1 | Workflow menu defaults to design directory; manual/form launch and legacy run URLs stay available | passed isolated UAT; final CI pending | Evidence report below |
| D1 | templates | none | Published flow can become an organization template with immutable revisions, update/archive and independent draft instantiation | passed focused checks and isolated UAT | Evidence report below |
| E1 | lead / QA | A–D | Isolated browser journeys with playtest feedback and synthetic approval project; refresh/reconnect creates zero extra runs; project A/B isolation | passed isolated UAT; final CI pending | Evidence report below |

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

## Candidate verification (2026-12-10)

Preview: http://127.0.0.1:13150/zh/workflows (API 18150).
Dedicated cloned database, cache and worker; schedules guarded. No daily-port update.

Isolated real-browser evidence is retained in the chat delivery folder
`workflow-conversation-project-20261210`:

- `browser-results.json`: real playtest-feedback v6 execution, output and refresh;
  project approval in the source conversation, same run entering project history.
- `remaining-browser-results.json`: two cards select exact runs, ordinary/project
  A/project B ownership separation, legacy published manual launch succeeds.
- `template-browser-results.json`: save through the BFF, independent private drafts,
  unresolved references visible, append v2 without changing v1, archive and restore.
- `final-read-smoke.json`: final-candidate cold login, desktop/mobile deep link,
  GET-only refresh and retained editor input/output controls (pending final rerun).

Defects repaired during acceptance: missing template BFF; template audit UUID
serialization; obsolete directory-navigation fixtures; template creation permission;
source-ID errors; and first-tenant hydration clearing a selected run. The latter
has a red-before/green-after regression, including real tenant-switch refusal.

Independent integrated code review found no additional confirmed P1/P2 at 1a2e53a.
The cold-login patch is undergoing a separate focused review. No additional
refactor is required: native execution ownership and existing panel/query contracts
cover the change without introducing a parallel task lifecycle.

Full CI and CodeQL must pass for the final pushed SHA. Earlier intermediate failures
are not acceptance evidence. Final gate IDs and browser rerun outcomes are recorded
in the external acceptance report to avoid changing the tested candidate.
