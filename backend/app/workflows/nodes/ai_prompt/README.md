# ai.prompt

Asks one of the organization's models something and hands the answer on. The
step writes its own instructions; the prompt is bound from the run. With
`structured_output_schema` the model answers with an object of that shape,
checked before the next step runs.

It has no tools, so it never waits on an approval. It runs as the step's own
agent through `_model_step`, so the step's `max_cost_usd`, the workflow's budget
and the organization's limit apply, its cost is booked on the workflow run, and
the run is in Activity. Publishing checks that the author may use the model.

The editor can resolve an exact Langfuse text prompt version into
`langfuse_prompt`. The snapshot records its name, version, compiled text and
SHA-256 digest. It is saved through the editor's normal draft autosave and
frozen in the published graph. Execution reads this snapshot without contacting
Langfuse. Per-run feedback still enters through the `prompt` input binding.
Detach the snapshot before editing the instructions directly. Hash validation
detects inconsistent saved content; it is a content fingerprint, not a signature
of the external prompt author. Prompt identity and digest accompany the model
call's trace when tracing is enabled for the organization.
