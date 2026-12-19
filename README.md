# QK-4

**Ask before you build.** Paste a brief; QK-4 returns the questions it leaves
unanswered — in risk order, each with a recommended default answer so "yes"
is a complete reply — then folds your answers into a spec where settled
decisions, accepted assumptions and still-open questions are kept apart.

Zero dependencies, no account, no network, no model call. The same brief
always produces the same questions, so the output can be diffed, argued with
and used as a CI gate.

![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![Dependencies](https://img.shields.io/badge/dependencies-0-blue)
![License](https://img.shields.io/badge/license-MIT-green)

## Why

The most expensive bug is building the wrong thing confidently. A brief like
"a simple, modern booking page, customers pay online, we need it soon" hides
decisions about who it is for, what is out of scope, how payment is confirmed,
what data is kept, and what happens when something fails halfway. QK-4 makes
those decisions visible *before* code exists, when changing them is free.

## Quick start

```sh
git clone https://github.com/tunnabri-ops/QK-4.git
cd QK-4
node src/cli.js analyze examples/vague-brief.md   # exit 2: not ready
node src/cli.js questions examples/vague-brief.md
node src/cli.js spec examples/vague-brief.md --answers examples/answers.json --out SPEC.md
node src/cli.js serve                             # local studio on 127.0.0.1:4174
node --test                                       # 20 tests
```

## What it checks

**12 decision dimensions**, scored covered / weak / missing from evidence
sentences in the brief: who it is for, the problem, scope in, scope out,
inputs, outputs, data kept and for how long, access and permissions, edge
cases and limits, failure behaviour, how success is measured, and deadline /
budget / constraints.

**Conditional questions** fire when a brief mentions a risky feature but not
the detail that usually breaks it — payment without confirmation or refund
handling, login without password recovery, uploads without type/size limits,
delete without meaning, "live" without a freshness target, mobile without
offline behaviour, notifications without opt-out, AI without a fallback and
cost cap, migration without rollback, languages without a missing-translation
rule. State the detail and the question disappears.

**Vague-word lint**: "fast", "simple", "soon", "seamless" and friends are
listed with counts and context, because they sound like decisions and are not.

**Readiness gate**: `ready`, `ready-with-assumptions`, or `not-ready` when
high-risk questions are still open. The CLI exits `2` when not ready, so
`qk4 analyze brief.md` works as a gate in CI or an agent workflow.

## Answers and the spec

Answers are a JSON map of question id to answer text, or `"default"` to accept
the recommendation:

```json
{ "q-data": "Store name, phone and slot for 90 days, then delete.",
  "q-access": "default" }
```

`qk4 spec` produces a Markdown spec with the original brief, constraints
stated in it, what the brief already decides, decisions, assumptions
(accepted defaults, labelled as such), open questions (never silently
dropped), acceptance checks derived from the decisions, and the vague words
still to pin down.

## Local studio

`node src/cli.js serve` opens a studio on `127.0.0.1` only: paste a brief,
see coverage per dimension, answer each question (tick "use recommended" or
write your own), build the spec and download `SPEC.md`. Brief templates for
feature, bugfix, API and automation work are built in
(`node src/cli.js templates`).

## For AI agents

QK-4 ships an MCP stdio server with five read-only tools —
`analyze_brief`, `list_questions`, `build_spec`, `readiness_gate`,
`brief_templates`:

```sh
node src/cli.js mcp
```

`SKILL.md` in this repo tells an agent when and how to use it: run the gate
on a vague request, ask the high-risk questions in order, and build only
what the spec says is decided.

## Honest limits

- This is deterministic pattern matching, not understanding. It can miss a
  decision phrased unusually, and it can ask about something your team
  settled in a conversation it cannot see. Treat questions as prompts, not
  verdicts.
- Coverage measures whether a topic is *mentioned with evidence*, not
  whether the decision is good. A brief can score 100 and still be wrong.
- Recommended defaults are sensible starting points, not advice for your
  domain. Accepting one records it as an assumption so it stays changeable.
- English briefs only; the dimension and trigger patterns are English.
- It asks questions. It does not write the code, estimate the work, or
  replace talking to the person who asked for it.

## Development

```sh
node --test    # core, MCP and studio API tests, no install step
```

Layout: `src/core.js` (analysis, questions, spec), `src/cli.js`,
`src/server.js` (local studio), `src/mcp.js`, `public/index.html`,
`examples/`, `test/`.

## Inspiration

Modelled on the idea behind
[mattpocock/skills](https://github.com/mattpocock/skills) — an agent should
interview you about a plan before it writes code. QK-4 is an original,
dependency-free implementation of that idea as a deterministic tool instead
of a prompt: no code, text or assets were copied.

## License

MIT
