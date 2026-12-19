# Contributing

Thanks for helping QK-4 ask better questions.

- Keep it zero-dependency and deterministic. New rules belong in
  `src/core.js` as data (dimensions, triggers, vague words) where possible.
- Every new dimension or trigger needs a question with a recommended
  default, options, and a test showing it fires and stops firing.
- A rule that fires on briefs that already state the detail is a bug;
  include that case in your test.
- Run `node --test` before opening a pull request. No install step exists.
- Keep the README honest: claim only what the tool actually does, and state
  limits plainly.
