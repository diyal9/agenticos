# Langfuse phases one and two acceptance

## Candidate and scope

Base revision `a2624d8b11f579585b0c0a9df45e5406a3068193`, branch
`codex/sidebar-history-parity`, with the integration pushed through `130d956d932b63706fe49c59be00afa29cbe3196`.
Results below identify source inspection separately from live acceptance and
focused automated checks. The final live checks used the backend image deployed
at 11:57:35, followed by published workflow/Prompt changes without app restarts.

The approved outcome is a chat/project workflow run with a complete tool/model
trace, a pinned priority prompt, an annotated real omission, a same-sample rerun,
and rule/human/LLM judge comparison. Project milestones retain their existing
meaning.

## Scenario status

### Live chat retest at 2026-12-09 11:40 Asia/Shanghai

The headless browser signed in as the existing research A test account through
the login form, selected company `九九互动` through the account menu, selected
published `试玩反馈整理 · 质量验收` version 1 in the ordinary chat workflow
picker, and submitted the frozen sample. This is an actual browser/backend/model
journey, without API start bypass or model mocks.

- Workflow `4a603ee3-4e45-46e7-af98-5a24aa33321d`.
- Run `2f0f98de-394d-4094-8287-c9aad6ec27f9`, succeeded, 5/5 steps, 15.2 seconds.
- The chat was refreshed and still linked to the same run.
- The existing `查看执行步骤` entry opened the run. Its `查看调用链` link resolved
  to trace `01a258e3790671746f7995ce492edd3f` in the configured project.
- The browser check verifies the workbench link. The lead records remote
  observation readback as an additional acceptance criterion.

Local evidence is under
`C:/Users/Administrator/AppData/Local/AgenticOS/web-preview/langfuse-uat/`.
`02-chat-v1-result.png`, `03-workflow-v1-trace-link.png` and
`chat-v1-evidence.json` retain the observed run/link. The focused test lives in
the same local directory and uses the repository E2E fixtures. No session state,
token, password, browser trace or video is saved in these deliverables.

Initial harness discovery ran against Personal and found no company workflows.
Choosing the company through the normal organization menu corrected the setup.
The test record retains this organization-selection setup recovery.

| Case | Expected result | Result | Evidence or dependency |
| --- | --- | --- | --- |
| Chat workflow trace | Research account A opens the same actual Langfuse trace from chat after refresh | Workbench pass, remote check pending | Live v1 run and link evidence above |
| Project workflow trace | Corresponding project milestone opens the same run and trace without advancing on feedback | Workbench pass, remote check pending | Project run b55786a8, refreshed same link, 6/7 unchanged |
| Complete graph | Actual worker steps, model and executed tools have valid parents and labels | Open | Actual execution manifests verified, remote observation graph completeness remains unverified |
| Fixed prompt | Generation records the managed name/version and historical runs retain their snapshot | History pass, remote linkage pending | Real v1/v2/v3 graphs retain matching fixed versions and hashes |
| Real omission | QA marks an actual missed issue and retains source/run/case provenance | Pass | Baseline source quotation error and missing assignee state annotated through UI, refreshed |
| Same-sample comparison | Updated priority prompt produces a new run and comparable output | Pass for fixed sample | Final chat and project version 4, prior versions retained |
| LLM judge | Actual model grades the recorded output with frozen rubric and visible reasoning | Pass for fixed sample | Real judge plus human rejection and final approval recorded |
| Tenant boundary | Other organizations cannot resolve prompts or receive exported content | Source inspected | Server-resolved organization check and exporter allowlist present |
| Deployment failure | Langfuse outage does not prevent a workflow result or local QA verdict | Workflow pass, transport restored | Dedicated transport stopped, actual read_plan run completed, lead verified restored listener and Docker health 200 |

## Code review findings

### LF-QA-01 — per-agent provider coverage

`backend/app/agents/observability.py` configures a separate local Logfire instance
for agents/environments with their own tracing token. The new Langfuse processor
is attached only by global `setup_logfire`. Those model and tool observations can
therefore be absent from the Langfuse graph while global workflow step spans are
present. Expected behavior is either complete eligible export through both
supported instrumentation paths or an explicit, accurate unsupported state.
Severity high. The owner added the processor to local instances. Independent
source retest confirms this seam is covered. Actual per-agent/provider export
must still be exercised against the deployed service.

### LF-QA-02 — links without export provenance

`AgentRunnerService.trace_url` prefers Langfuse using the current deployment
organization and an existing trace ID. Old Logfire-only runs and standalone
agent runs outside the new export scope can consequently link to a trace that
Langfuse never received. Expected behavior is a provider link based on the run's
actual export eligibility/provenance. Severity high. The owner added nullable
AgentRun `trace_provider` persistence, repository finish support and a provider
guard on link resolution. The workflow admission saves trace context only when
`active_export()` is true. Independent source retest confirms legacy runs with
null provenance keep the existing fallback. A focused terminal-persistence and
historical-run regression test remains recommended.

### LF-QA-03 — managed prompt linkage

Initially prompt name/version existed only on the `workflow.ai_prompt` wrapper,
while Langfuse prompt linkage applies to generation observations. During review,
the owner added a trusted `prompt_scope` consumed by the span processor. Source
inspection confirms the intended propagation path. The added processor test
asserts inherited prompt name/version on child spans and absence after context
exit. The durable-step test asserts admission/step/model/tool parent IDs. Those
unit cases simulate tracing and do not replace real Pydantic AI generation,
tool execution or exact-version acceptance.

## Verdicts

Code review found the reported issues addressed in the revised source candidate.
Focused regression results and the lead's migration checks accompany this report
as separate evidence. The live workbench and fixed-sample quality checks below
have since passed. Remote graph completeness remains open, so the overall
delivery is not yet accepted.

A broad refactor is currently unnecessary. The findings can be addressed at the
existing instrumentation, run provenance and scoring seams. Reassess after
focused repairs and real entry-point acceptance.

Feishu publication and direct notification remain pending a verified acceptance
result. This local report contains no credentials or session state.

## Isolated project preparation

Research A created `小球对决 · Langfuse 验收` through the normal project dialog.
The create response and project heading were verified in the real browser.
Project ID is `9a323522-c7e1-47de-9f86-26db41a16f35`. Local evidence is
`project-created.json` and `05-project-created.png` in the evidence directory.
The original shared project and its signed build remain untouched by this UAT.

The final preparation used the existing production UI binding instead. The
original source build `Web-8f4803b49369-2d62394e` and its exact signed dependency
closure supplied 15 reference versions. Authenticated public APIs registered
those references as explicit QA prerequisites in the isolated project and
recorded QA-only decisions. This created no new game asset or build. All six
upstream milestones are accepted; device testing remains pending. The source
flow was read before and after fixture registration and was unchanged.

## Project journey and deployment interruption

The project discussion submitted the frozen sample through its native workflow
choice. It created actual run `b55786a8-cd4e-48e5-a7e1-825027219987` on project
workflow `25e2230e-c07b-4dd7-99e0-507e7562b246`.

The first test incorrectly expected an HTTP start response although this chat
entry dispatches through its socket. A concurrent backend deployment also
caused failed background reads. That attempt is recorded as interrupted. The
retest reopened the same persisted run without submitting another task.

The refreshed project retained the left milestone rail and the same six accepted
nodes. `查看执行步骤` linked to that exact run and then to trace
`01a258ed3a400f2d325ed7626ea2c9c1`. Evidence is
`project-run-evidence.json`, `06-project-feedback-result.png` and
`07-project-run-trace.png` in the local evidence directory.

## Observed quality loop

Baseline priority P1 was reasonable. The observed defects were an inaccurate
claim of literal source wording and missing assignee states. The actual judge
found source evidence 2/5 and next assignee 1/5. A opened this precise result in
the dataset UI, entered an evidence-based QA note, marked it failed and refreshed
to confirm persistence. Score is `2a9923b9-6256-4b72-bb8e-3eb8f72533ef`.

After that annotation, Prompt 2 and workflow version 2 were published. A submitted
the exact same sample through ordinary chat. Actual run
`d9d19b26-b0d2-4f38-a832-31bc353768ed` succeeded in 23.3 seconds with 5/5 steps.
Its detail showed version 2 and trace `01a258f18268a67b4e90c4ddfddb32a7` after
refresh. The output added correct source quotations and `待分配`, but also
introduced unprovided OS/browser versions, code fields and asserted causes.

The existing three judge criteria did not cover those unsupported details and
eventually scored 5/5 after an invalid structured judge response was retried.
Human QA rejected the actual v2 result through the UI, explicitly documenting
the new grounding issue. Score is `2490d6af-203c-4874-bc4a-26aaffb4f79c`, answering
AgentRun `2f21e71b-7eb1-432d-818d-46eb2bf4326e`. The dialog's source-run link was
checked before writing. Refresh confirmed the saved failure and note.
`12-v2-grounding-annotation.png` and its JSON record are the evidence.

Prompt 3 grounding correction and a final same-sample retest remain open at
this point. A rule-format mismatch was identified in the evaluator, so final
comparisons must use the same corrected case revision and keep earlier results.

## Actual tool entry

A started the published `Langfuse · 工具调用验收` workflow from ordinary chat with
the instruction to call `read_plan`. Run
`11e9f4cb-ab8c-4692-9e06-345079468d8c` completed 3/3 steps in 2.8 seconds.
AgentRun `3978b82f-00eb-4803-80db-d62cac641eee` answered that the tool returned
`No plan yet.`. Refresh retained the same run and trace link
`01a258f4009ea4f5f1a7678d9bd5182d`.

The model's prose alone does not prove tool execution. The lead must verify the
persisted tool-call record and ingested tool observation before marking the
complete tool graph accepted. Local evidence is `tool-run-evidence.json`,
`tool-nodes-evidence.json`, `10-tool-chat-result.png` and
`11-tool-workflow-trace.png`.

The same signed-in A browser subsequently read the answering run's actual
manifest. Request 0 records `read_plan` on `qwen-plus`, 4476 input tokens and 15
output tokens. Request 1 records the follow-up model response, 4515 input tokens
and 18 output tokens. `actual-tool-manifest.json` retains only safe request
indexes, model names, called tool names and usage. This corroborates the real
model/tool interaction independently from remote graph ingestion.

## Final same-sample candidate

Prompt 4 constrains output to original quotations, priority, source evidence,
unassigned owner and recording reproduction frequency. A submitted the same
frozen sample again through ordinary chat. Run
`965cc941-2c14-4492-ab02-0b69606ac1dc` succeeded 5/5 steps in 17.1 seconds and
linked to trace `01a259014904a085f4544470c0b2a06b`. The settled chat UI retained
the result after refresh. Manual inspection found all three source facts,
P0/P1/P2 and `待分配`, with no invented environment, code field, cause or frequency
assertion in the final result.

The final real judge score is `ed7b4e07-fc7a-4622-8142-01e518544b89`, source
AgentRun `649098be-07b5-4457-9c52-2b4f35dd3780`, dataset version 2. The judge's
four criteria each scored 5/5. A checked the source-run link, entered a scoped QA
approval note, marked passed and refreshed the same score. The persisted note
explicitly limits the decision to this fixed sample. Evidence is
`20-v4-final-review-annotation.png` and its JSON record.

The project variant was also published with the same fixed Prompt 4. A submitted
the sample through the existing production node discussion. Actual project run
`323c7388-3413-45e1-926a-036c84d7fa40` retained workflow version 4 and trace
`01a25902a6d23bb3e91e8621a03e17d1`. The first harness read an older card before
history hydration completed. The recovery reopened the new persisted run, without
resubmitting. Both before/after reads retained the same six accepted milestones.
Evidence is `project-v4-evidence.json`, `18-project-v4-feedback.png` and
`19-project-v4-trace.png`.

`historical-versions.json` records separate real UI/API checks that workflow
versions 1, 2 and 3 retain their corresponding managed Prompt versions and exact
snapshot hashes. Final chat evidence is `chat-v4-evidence.json`,
`v4-chat-output.txt`, `16-chat-v4-result.png` and
`17-workflow-v4-trace-link.png`.

## Controlled outbound outage

After the lead verified that the dedicated host transport on port 18886 was
stopped, A started a fresh actual tool workflow through ordinary chat. Run
`b54c2f49-6c68-4c07-9372-b9db6480911e` completed 3/3 steps in 3.7 seconds. Its
child `d610f50b-3fd8-461e-82d2-5e228151cb13` manifest records `read_plan` followed
by the model's final response. Refresh retained the result. This verifies
business execution during the controlled export outage. The lead was immediately
asked to restore the transport and owns the restoration/log verification.

The lead subsequently reported restoration of the scheduled transport process,
a listening port 18886 and HTTP 200 from the Langfuse health endpoint inside
Docker. No further application restart or source change was required for that
restoration. This restoration evidence belongs to the lead's operational check.

Evidence is `outage-run-evidence.json`, `outage-tool-manifest.json`,
`21-outage-chat-result.png` and `22-outage-workflow-result.png`. Remote export of
this outage run is not an acceptance requirement and has not been claimed.

## Current acceptance conclusion

The live workbench entry points, fixed-sample quality loop, human decisions,
actual tool request and controlled-outage execution have passed their scoped
checks. Remote Langfuse graph completeness remains open. A valid link and a real
model manifest do not establish that Langfuse displays every model and tool child.
The overall two-phase delivery must stay unaccepted until that required remote
graph evidence is resolved or reported as a concrete blocker.

## Final lead readback and publication

The final chat trace returned 14 unique observations and two generations with a
correct conversation UUID. Project and tool traces returned only three records
each. Real tool execution is supported by the actual model request manifest.
Remote tool-child visibility remains open. The report and six screenshots were
verified in the user-provided Feishu document at revision 136, and the requested
notification was acknowledged. Overall acceptance remains open for LF1.

## Follow-up transport forensics

A new real run in an isolated full database clone captured the actual filtered
OTLP wire batches without restarting the daily deployment. Eight unique spans
include two qwen-plus calls and the real read_plan tool. Three HTTP 200 responses
contain queued jobs 825/826/827, not OTLP partial-success reports.

Ten identical queries return 0/8/8/8/8/0/0/8/8/8 with empty meta and no cursor.
All seven complete responses match the sent span IDs, trace IDs, parents, names,
models and token usage. An independent read-only review confirmed these counts
and found no unredacted credential patterns. This establishes a read-consistency
failure for this sample, without establishing permanent loss or a specific
server-side cause. Historical queries still expose complementary subsets.

The [forensic report](2026-12-09-langfuse-trace-forensics.md) lists missing
model/tool IDs, per-batch acknowledgements and specific service-owner questions.
LF1 remains open.
