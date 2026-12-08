# Role context and planning iteration

Target user: the person directing AgenticOS repository development in the main
Codex chat. Base revision: `9612eaf83`. The user wants role selection to focus
the conversation on relevant context and wants subsequent development to follow
a plan, implementation, verification and repair loop. A visible label is a brief
status cue, not the mechanism that selects context.

| ID | Owner | Dependencies | Acceptance criterion | Status and evidence |
| --- | --- | --- | --- | --- |
| R1 | Main chat | None | `AGENTS.md` tells the lead how to select and refresh a working perspective from task intent, without treating the perspective as a product role or a dispatched agent. | Complete: task table added under Repository development team. |
| R2 | Main chat | R1 | Substantive development uses planning and iteration by default; a bounded version continues through acceptance, while small fixes retain a short loop. | Complete: version mode entry updated. |
| R3 | Main chat | R1, R2 | The documentation change is reviewed for consistency with the existing team workflow; validation outcome is recorded. | Complete: `git diff --check` passed and the role/version guidance remains consistent with the team workflow. `python scripts/docs_drift.py` cannot run because its existing `except` syntax raises `SyntaxError` at line 180. |

This changes coding-agent collaboration guidance only. It does not add a runtime
role router or change how AgenticOS product agents are authorized.
