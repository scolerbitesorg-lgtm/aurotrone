# Signup benchmark harness

The harness uses its local mock signup by default. To replay a response file, pass `--replies path/to/replies.txt`, with one reply per line. For model inference, pass `--model-url` with the OpenAI-compatible chat completions endpoint. Add `--examples` to include four worked `CLICK`/`FILL` examples in the system prompt. Leave it off for the baseline. `--examples` applies only to model inference, not replay.

A signup passes when the page shows an explicit confirmation. An empty error page or a model saying `DONE` alone does not count. If the main page navigates during a reply, the harness discards actions for the old document and reads the new one. The run is still bounded by `--max-turns`.

The prompt includes a control's label, placeholder and input type when the page provides them. An identical action batch on the same visible page stops with `loop at ...` before those actions run a second time. A different value in the model's reply, new page text, or different controls are not treated as the same batch and page.

Ad blocking is on by default (`--block-ads`). The harness blocks requests to the configured Google ad domains and Google vignette redirects, ignores known `aswift` ad frames, and reads the form again if a click was diverted. Use `--no-block-ads` when ads are part of the test. This does not bypass CAPTCHA, sign-in, or access controls.

Use `--no-submit` for a dry run. Before clicking a submit control, the harness stops, writes `blocked submit` and `blockedSubmit: true` to the run and turn, and keeps the preceding fills. `confirmed` remains false. It also blocks non-read HTTP methods in the test page. This is a guard against routine form submissions, not a guarantee that an arbitrary site cannot change state (for example, a site could write through a GET). Prefer the local mock when no external changes are allowed. The flag is off by default.
