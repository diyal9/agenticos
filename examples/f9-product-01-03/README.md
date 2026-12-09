# Product approval 01–04

Use `install.py --product-approval <deployment.json>` for production, or
`--product-approval-rehearsal` for a rehearsal. Both variants stop at 04 after
the art, server, and client recipients have each accepted their own order for
the signed PRD. A rehearsal has its own names, receipt, and version chain.

The deployment file names the organization, project, version, round, producer,
QA, art, server and client members, and the currently published agent pins.
The installer verifies organization membership before creating definitions.
It validates and publishes each graph through the normal editor APIs, pins the
four calls to those versions, and links the entry and stages to the project.
Pass the existing session token on standard input.

Start from **Project → Workflows** with the original brief and reference
material. The producer confirms the five intake entries and the prototype scope.
Workbench supplies the real candidate. QA and the producer review that candidate,
then the producer signs the material and play-feel decisions separately.
After the lock, the producer assigns the kickoff in its own approval.
The optional 04 manual entry handles an existing PRD with separate provenance.

Each handoff keeps its native run evidence. A missing approval or mismatched
version cannot complete the chain. The old installer defaults to the five-stage
pilot when neither product approval option is selected.
