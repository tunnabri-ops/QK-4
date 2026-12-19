# AGENTS.md

- Zero dependencies, Node >= 18, CommonJS. Do not add packages.
- `src/core.js` must stay deterministic and offline: same brief in, same
  questions out. No model calls, no network, no clock or random input.
- Questions must keep a recommended default and options; a question without
  a default breaks the "yes is a complete reply" contract.
- Unanswered questions must stay visible in the spec. Never drop or
  auto-answer them.
- The studio server binds 127.0.0.1 only (the CLI does the binding).
- Run `node --test` before committing; add a test for every new dimension,
  trigger or vague-word rule.
