#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const core = require('./core');

const HELP = `QK-4 — ask before you build

Turn a vague brief into the questions that should be answered before code,
each with a recommended default, then fold the answers into a spec.

Usage:
  qk4 analyze <brief.md|->            Coverage, vague words, readiness
  qk4 questions <brief.md|->          Prioritised questions only
  qk4 spec <brief.md|-> [--answers answers.json] [--out SPEC.md]
  qk4 templates [--id feature]        Brief templates that score well
  qk4 serve [--port 4174]             Local web studio (127.0.0.1 only)
  qk4 mcp                             MCP stdio server for agents

Answers file: JSON mapping question id -> answer text, or "default"
to accept the recommended answer. Example: {"q-user": "default"}

Exit code: 0 when ready or ready-with-assumptions, 2 when not-ready
(high-risk questions still open), 1 on usage errors. That makes
"qk4 analyze brief.md" usable as a CI gate before work starts.
`;

function readBrief(file) {
  if (!file) throw new Error('a brief file is required (use - for stdin)');
  return file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(file, 'utf8');
}

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function printAnalysis(a) {
  console.log(a.title);
  console.log('type: ' + a.type + ' · words: ' + a.words +
    ' · coverage: ' + a.coverage + '/100 · readiness: ' +
    a.readiness.score + '/100 (' + a.readiness.verdict + ')');
  console.log('');
  for (const d of a.dimensions) {
    const mark = d.status === 'covered' ? 'ok  ' : d.status === 'weak' ? 'weak' : 'MISS';
    console.log('  [' + mark + '] ' + d.label);
  }
  if (a.vague.length) {
    console.log('');
    console.log('vague words: ' + a.vague.map((v) => v.term + ' ×' + v.count).join(', '));
  }
  if (a.constraints.length) {
    console.log('');
    console.log('constraints stated:');
    for (const c of a.constraints) console.log('  - ' + c);
  }
  if (a.readiness.blockers.length) {
    console.log('');
    console.log('blockers (high-risk, unanswered): ' + a.readiness.blockers.length);
  }
}

function printQuestions(a) {
  if (!a.questions.length) {
    console.log('No questions: the brief covers every dimension QK-4 checks.');
    return;
  }
  a.questions.forEach((q, i) => {
    console.log((i + 1) + '. [' + q.risk + '] (' + q.id + ') ' + q.question);
    console.log('   why: ' + q.why);
    console.log('   recommended: ' + q.recommended);
    console.log('   options: ' + q.options.join(' | '));
  });
}

function main(argv) {
  const [command, file] = argv;
  const rest = argv.slice(2);
  switch (command) {
    case 'analyze': {
      const a = core.analyzeBrief(readBrief(file));
      if (rest.includes('--json')) console.log(JSON.stringify(a, null, 2));
      else printAnalysis(a);
      return a.readiness.verdict === 'not-ready' ? 2 : 0;
    }
    case 'questions': {
      const a = core.analyzeBrief(readBrief(file));
      if (rest.includes('--json')) console.log(JSON.stringify(a.questions, null, 2));
      else printQuestions(a);
      return a.readiness.verdict === 'not-ready' ? 2 : 0;
    }
    case 'spec': {
      const answersFile = flag(rest, '--answers');
      const answers = answersFile ? JSON.parse(fs.readFileSync(answersFile, 'utf8')) : {};
      const result = core.buildSpec(readBrief(file), answers);
      const out = flag(rest, '--out');
      if (out) {
        fs.writeFileSync(out, result.markdown);
        console.log('wrote ' + out + ' · readiness ' + result.readiness.score +
          '/100 (' + result.readiness.verdict + ') · open questions: ' + result.open.length);
      } else process.stdout.write(result.markdown);
      return result.readiness.verdict === 'not-ready' ? 2 : 0;
    }
    case 'templates': {
      const id = flag(argv, '--id');
      const list = core.templates().filter((t) => !id || t.id === id);
      if (!list.length) throw new Error('unknown template: ' + id);
      for (const t of list) console.log(t.body + '\n');
      return 0;
    }
    case 'serve': {
      const port = Number(flag(argv, '--port') || 4174);
      const { createServer } = require('./server');
      createServer().listen(port, '127.0.0.1', () => {
        console.log('QK-4 studio: http://127.0.0.1:' + port + ' (local only)');
      });
      return 0;
    }
    case 'mcp': {
      require('./mcp').start();
      return 0;
    }
    case undefined:
    case '--help':
    case '-h':
    case 'help':
      process.stdout.write(HELP);
      return 0;
    default:
      console.error('unknown command: ' + command + '\n');
      process.stdout.write(HELP);
      return 1;
  }
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error('error: ' + err.message);
    process.exitCode = 1;
  }
}

module.exports = { main };
