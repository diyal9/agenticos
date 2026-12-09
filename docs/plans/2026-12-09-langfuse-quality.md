# Langfuse tracing and quality delivery

Base revision `a2624d8b11f579585b0c0a9df45e5406a3068193` on
`codex/sidebar-history-parity`. The working tree was clean at admission.
Runtime and console changes are pushed through
`130d956d932b63706fe49c59be00afa29cbe3196`.

The approved scope covers phases one and two, including workflow/model/tool
tracing, pinned prompts, human review and an actual LLM judge. Overall business
acceptance remains open for remote trace completeness.

| ID | Owner | Dependencies | Acceptance | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| LF1 | backend | Vault and network | Chat/project runs expose the complete actual remote model/tool graph | Open, read consistency failed | New real run sends 8 spans in 3 acknowledged batches; 10 identical reads return 0/8/8/8/8/0/0/8/8/8, no cursor. Historical project/tool reads expose complementary subsets. See forensic report. |
| LF2 | quality | LF1 link | Pinned prompts and historical run versions are retained | Passed | Langfuse Prompt 1–4, matching published snapshots and historical version checks. |
| LF3 | quality | LF2 | Annotate an actual omission, revise, replay the same sample, compare rule/human/judge results | Passed for one frozen sample | Missing owner state and inaccurate evidence repaired. Final score ed7b4e07-fc7a-4622-8142-01e518544b89 passes rule, four judge criteria and human review. |
| LF4 | console | LF1, LF2 | Existing detail/design pages expose a trace link and prompt/eval controls | Passed | A's ordinary chat and project UI journeys, refreshed same runs, existing milestones. |
| LF5 | lead | LF1–LF4 | Deploy, test, publish screenshots and notify | Stage report delivered | Local deployment, 6 screenshots verified in Feishu revision 136, bot notification acknowledged. Full graph remains open. |

## Credentials and deployment

Internal Langfuse health reports 4.71.0 at
`https://ai-langfuse-test.forevernine.net`. Project ID is
`cmxfj4pu100062h2z60yo54nz`.

The supplied test key pair was migrated into the existing Vault as the private
HTTP credential `Langfuse · AI工作台测试`, reference
`e86f6fee-6c5f-4d46-a517-8eda49971bb7`. Owner's normal credential listing confirms
`can_edit=true`. Public key is the credential username, private key its token,
and its sealed allowed origin is the internal HTTPS host. API and worker resolve
that reference per operation. The integration uses the supplied key pair. Temporary plaintext credential files
were removed after the Vault migration. Runtime configuration contains only the
credential reference and endpoint metadata.

Deployment config is outside the repository at
`%LOCALAPPDATA%/AgenticOS/web-preview/it-113-company/compose-langfuse-phase12.json`.
The deployment sets `LANGFUSE_BASE_URL`, `LANGFUSE_PROJECT_ID`,
`LANGFUSE_ORGANIZATION_ID`, `LANGFUSE_CREDENTIAL_SECRET_ID` and this machine's
optional `LANGFUSE_PROXY_URL`. The exact-host CONNECT tunnel runs as the hidden
scheduled task `AgenticOS-Langfuse-Tunnel`, with TLS verification enabled.

A 48,933,000-byte pre-deployment database backup is retained locally. Migration
`0420_workflow_trace_context.py` passed upgrade, schema check, downgrade and
upgrade again on a schema clone, then was applied to the local deployment.

## Scope decisions and actual records

The original draft contained a disconnected, unconfigured agent node. To preserve
that canvas, acceptance uses a copy from the last published valid graph. Chat and
project adapters share the same pinned priority Prompt. Project prerequisites
reuse explicitly marked QA references to actual signed source versions.

- Final chat run `965cc941-2c14-4492-ab02-0b69606ac1dc`, five steps, 17.1 seconds.
- Final project run `323c7388-3413-45e1-926a-036c84d7fa40`, unchanged progress 6/7.
- Actual tool run `11e9f4cb-ab8c-4692-9e06-345079468d8c`, request manifest records `read_plan`.
- Outage run `b54c2f49-6c68-4c07-9372-b9db6480911e`, three steps, 3.7 seconds with the transport stopped.
- Transport restoration verified a scheduled pythonw process, listening port and HTTP 200 from inside Docker.

The comparison freezes one input/reference, dataset version 2 and the calibrated
four-criterion rubric. The regex evaluator was versioned to support both observed
layouts. Human review caught an unsupported assertion that the judge rated highly,
and that observation informed the final constrained Prompt 4.

## Verification and publication

Focused batches passed 55 integration-related tests, 282 durable workflow tests,
95 frontend tests, 64 adjacent model tests and 18 route/refusal tests. These batches
contain overlapping tests. The six new platform modules have 100% scoped coverage
across 307 statements and 94 branches. Ruff, focused ty, the route guard and
repository documentation guards passed. Exact-SHA CI is being checked separately.

The stage report was appended to the user-provided Langfuse deep-dive document.
Its text, final score, open graph criterion and six embedded images were read back
at revision 136. The notification returned message ID
`om_x100b7eb9dff684a4ce537d5e739b96c`.

[Stage report](https://forever9.feishu.cn/wiki/XsECwS7LUirmzuk1snucbcgun6c#doxcnlgzwxbw6FMWzMKTJ9vNClc)

[Detailed QA evidence](langfuse-phase12-qa.md) records the independent review and
browser scenarios. Local credential-free evidence is under
`%LOCALAPPDATA%/AgenticOS/web-preview/langfuse-uat/`.

## Remaining dependency

### Full conversation and workflow content follow-up

The user now requires complete visible input/output for one ordinary conversation
and one real workflow, after requesting cleanup of earlier test traces. Base revision
is `fe49ca3f6f422dc18b2eb2f78f3e178d9cd95cd1`. Preserve all unrelated company-access
and console work currently present in the shared working tree.

| ID | Owner | Acceptance | Status | Evidence |
| --- | --- | --- | --- | --- |
| IO1 | lead | Opt-in redacted I/O; none cannot be widened | Passed | Independent QA; 76 tests; exporter 266 statements/108 branches, 100% coverage |
| CHAT1 | backend chat | Two turns share a session and retain separate traces | Business passed; remote graph open | Session 0f962208-56b1-4054-8b3b-dd00e1bd6f2b; two completed turns with actual read_plan |
| FLOW1 | backend workflow | Actual inputs/results; cross-worker privacy | Passed | Five-step run 32f2cc86-58e5-42b9-8990-624edea8d86b succeeded; independent privacy tests |
| UAT1 | lead + QA | Complete remote model/tool graph | Failed remote completeness | 18 worker spans HTTP 200; repeated queries 9/12/12 complementary rows; UI partial |

Only the selected organization can export content. Deployment capture is off by
default and must be enabled on both API and worker. Agent content suppression,
tenant isolation, credential scrubbing, bounded payloads and durable privacy
inheritance are required gates, not optional UAT exclusions.

Only the Langfuse URL and project key are available. Follow-up captures a real
run after the application filter: all eight spans, including two actual models
and read_plan, match complete remote responses. Three batches receive HTTP 200
with queued job IDs, not processing-completion receipts. Ten identical reads
alternate between eight records and none, without continuation cursors.

This proves read inconsistency for that sample, not permanent span loss or a
specific server-side cause. Historical project and tool traces still return
complementary subsets. Server job, storage and query evidence is needed to locate
the boundary. The complete remote graph criterion stays open. See the
[per-span forensic report](2026-12-09-langfuse-trace-forensics.md) for the exact
model/tool IDs, queue jobs and service-owner questions.


### Full-content candidate evidence

Isolated API/frontend on 8019/3119 use a cloned database. Daily 3000 is unchanged.
Chat traces are `01a25a10ea99065127b055e8fd7fa699` and
`01a25a110002d8cc0d105139143a1ea3`. Successful workflow trace is
`01a25a140605d70bd8cae50f69762037`: six real generations and four tool calls.
The worker sends 18 distinct observations in three HTTP-200 batches. Remote reads
return complementary 9 or 12 records without a continuation cursor. Native Langfuse
shows actual admission input and read_plan output, but an incomplete tree.
Acceptance into a queue is not processing completion or a complete readable graph.

Credential-free per-span receipts, queries, screenshots and report are under
`%LOCALAPPDATA%/AgenticOS/web-preview/langfuse-full-io/acceptance.md`. The service
owner must compare completed queue jobs, blob objects and per-instance
`events_full`/`events_core` ID lists. No specific server cause is confirmed.
Do not replay observations or label a merged response union as a passing read.


### Project and workflow session context follow-up

User requested readable project/workflow context and a complete graph. Base is
`a61f4d48212345c058640278a3a6176f490a66d6`. Preserve unrelated dirty changes.

| ID | Owner | Acceptance | Status | Evidence |
| --- | --- | --- | --- | --- |
| META1 | lead | Tenant-resolved project/workflow names and URLs on every span; same session UUID | Passed | 121 focused tests; native Session title and attributes verified |
| META2 | backend | Durable workers restore the run's pinned version after republishing | Passed | Real run bef111d7 pinned v3 after publishing v4; 338 adjacent tests |
| GRAPH2 | QA | A single remote query and UI show all actual models/tools/nodes | Failed; external cause unresolved | Same Session and fixed query returns 12 then 9 complementary records within 103 ms; proper cursor traversal only 12 |
| META-UAT | lead | Real project chat and workflow retain readable context after refresh | Passed for association; graph still failed | Session 533a4be1-cc4b-432e-8e0b-cd5deeb4596b; readback metadata correct, 4/17/17 graph subsets |

Do not update the original Feishu wiki: the coordinator relayed the user's stop
instruction. Keep new evidence locally until a new document destination is given.


Metadata UAT uses a state-backed private project in the isolated database. A chat
and a five-step workflow retain session identity and readable business titles.
The run has no execution project; observability alone follows its source chat's
project. Worker execution after publishing version 4 still exports pinned version
3. Every returned observation has the expected names/IDs/URLs. Langfuse converts
the numeric version metadata to a JSON number; both value and immutable version
ID were checked. The native Session and attributes panels were inspected and
screenshotted. The complete remote graph is still not accepted: fresh queries
return complementary 4 or 17 records, with no continuation cursor.

Local evidence: `%LOCALAPPDATA%/AgenticOS/web-preview/langfuse-business-context/`.
The Web check exercises persistence and association; it does not certify the
quality of the model's feedback summary. New run records are never replayed to
make the graph appear complete. Daily deployment remains with the coordinator.
