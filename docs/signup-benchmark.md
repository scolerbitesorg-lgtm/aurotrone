# Signup benchmark harness

The harness uses its local mock signup by default. To replay a response file, pass `--replies path/to/replies.txt`, with one reply per line. For model inference, pass `--model-url` with the OpenAI-compatible chat completions endpoint. Add `--examples` to include four worked `CLICK`/`FILL` examples in the system prompt. Leave it off for the baseline. `--examples` applies only to model inference, not replay.

A signup passes when the page shows an explicit confirmation. An empty error page or a model saying `DONE` alone does not count. If the main page navigates during a reply, the harness discards actions for the old document and reads the new one. The run is still bounded by `--max-turns`.

The prompt includes a control's label, placeholder and input type when the page provides them. An identical action batch on the same visible page stops with `loop at ...` before those actions run a second time. A different value in the model's reply, new page text, or different controls are not treated as the same batch and page.

Ad blocking is on by default (`--block-ads`). The harness blocks requests to the configured Google ad domains and Google vignette redirects, ignores known `aswift` ad frames, and reads the form again if a click was diverted. Use `--no-block-ads` when ads are part of the test. This does not bypass CAPTCHA, sign-in, or access controls.

Use `--no-submit` for a dry run. The harness skips final submit controls, records `blocked submit` and `blockedSubmit: true` on the affected turn, and reads the page again so the model can fill any missing fields. It does not treat a blocked submit as confirmation. An intermediate button implemented as a native submit can be allowed by its exact label using `--no-submit-allow "Signup"` (repeatable). Recognized final labels such as `Create Account`, `Register`, `Place Order` and `Confirm` remain blocked. Intermediate POSTs are allowed by default. Add `--block-posts` to also block HTTP POST requests in the test tab, including intermediate steps. Both flags are off by default. `--no-submit` is a click guard for known controls, not a guarantee that the site cannot change state through another control or request. Use the local mock when no external changes are allowed.

The snapshot distinguishes text fields, selects, radios, checkboxes and buttons, and marks disabled and read-only fields. `FILL` leaves locked fields untouched, selects an enabled option by value or label, and checks the requested radio option or changes a checkbox to the requested state. Use `checked` or `unchecked` for a checkbox.

If the model still tries to fill a locked control, the turn records `skipped disabled [n]`, leaves the value untouched, and runs the remaining actions in the batch. An empty snapshot is retried up to three times before the harness reports that the page has no actionable elements.

In `--no-submit` mode, a recognizable final form with every required field filled can finish with `preSubmitComplete: true`, `confirmed: false`, and `form complete, submit blocked`. This counts filled required controls (including a prefilled disabled field or a checked radio in a required group); it does not prove server-side validation or account creation. Checkbox groups are not counted. Do not count intermediate forms: identify their submit label in `--no-submit-allow` (for example, `--no-submit-allow "Signup"`).

Turn records include the page URL and counts of detected required fields. The harness stops when it bounces back to the first of two pages without an increase in the number of completed required fields.

When a submit click leaves the same form on the page with missing or invalid controls, the harness resets loop detection once for that validation state and tells the model which fields to fix. This does not increase the run's turn limit. Repeating the same rejected batch again can still stop as a loop.
