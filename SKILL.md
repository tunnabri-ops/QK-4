# QK-4 — ask before you build

Use this when a request is vague enough that building immediately would mean
guessing: no named user, no scope cut line, risky features (payment, login,
uploads, AI) mentioned without detail, or words like "simple", "fast" and
"soon" doing the work of decisions.

## Workflow

1. Run the gate on the brief:
   `node src/cli.js analyze brief.md` (or the MCP `readiness_gate` tool).
2. If the verdict is `not-ready`, ask the high-risk questions first, in the
   order given. Each question has a recommended default — present it, so the
   user can accept with a plain "yes" or correct the one thing that differs.
3. Record answers as JSON (`question id -> answer`, or `"default"`), then
   build the spec: `node src/cli.js spec brief.md --answers answers.json`.
4. Build only what the spec lists as decided. Treat assumptions as
   changeable and say so. Never quietly resolve an open question by guessing;
   either ask, or state the assumption you are proceeding under.
5. Check the work against the spec's acceptance checks before calling it done.

## Rules

- Do not ask questions the brief already answers; QK-4 only lists the gaps.
- Do not present a recommended default as the user's decision. It is an
  assumption until they confirm it.
- A `ready` verdict means the brief covers the checked dimensions, not that
  the plan is correct. Say that plainly if asked.
