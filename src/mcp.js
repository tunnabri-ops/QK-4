'use strict';
/**
 * Minimal MCP stdio server (newline-delimited JSON-RPC).
 * Read/analyse only: it questions a brief the caller supplies and drafts a
 * spec from answers the caller supplies. Nothing reaches the network or
 * writes to disk, so an agent can call it before it starts building.
 */
const readline = require('node:readline');
const core = require('./core');

const BRIEF = { type: 'string', description: 'The brief, plan or task description, as plain text or Markdown.' };
const ANSWERS = {
  type: 'object',
  description: 'Map of question id -> answer text, or "default" to accept the recommended answer.',
  additionalProperties: { type: 'string' },
};

const TOOLS = [
  {
    name: 'analyze_brief',
    description: 'Score a brief across 12 decision dimensions (audience, scope in/out, data, access, failure, success metric, ...), lint vague words, and return a readiness verdict. Call this before building from a vague request.',
    inputSchema: { type: 'object', properties: { brief: BRIEF }, required: ['brief'] },
  },
  {
    name: 'list_questions',
    description: 'Return the prioritised questions a brief leaves unanswered, each with why it matters, a recommended default answer and options. Ask these, in order, before writing code.',
    inputSchema: { type: 'object', properties: { brief: BRIEF }, required: ['brief'] },
  },
  {
    name: 'build_spec',
    description: 'Fold answers (question id -> answer, or "default") into a SPEC.md with settled decisions, explicit assumptions, open questions and acceptance checks. Unanswered questions stay visible.',
    inputSchema: {
      type: 'object',
      properties: { brief: BRIEF, answers: ANSWERS },
      required: ['brief'],
    },
  },
  {
    name: 'readiness_gate',
    description: 'Answer only the gate question: is this brief ready to build, ready with stated assumptions, or not ready because high-risk questions are open?',
    inputSchema: {
      type: 'object',
      properties: { brief: BRIEF, answers: ANSWERS },
      required: ['brief'],
    },
  },
  {
    name: 'brief_templates',
    description: 'Return brief templates (feature, bugfix, API, automation) that cover the dimensions QK-4 checks.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function callTool(name, args = {}) {
  switch (name) {
    case 'analyze_brief':
      return core.analyzeBrief(args.brief || '');
    case 'list_questions': {
      const a = core.analyzeBrief(args.brief || '');
      return { coverage: a.coverage, readiness: a.readiness, questions: a.questions };
    }
    case 'build_spec': {
      const r = core.buildSpec(args.brief || '', args.answers || {});
      return {
        markdown: r.markdown, readiness: r.readiness,
        settled: r.settled, assumptions: r.assumptions, open: r.open,
      };
    }
    case 'readiness_gate': {
      const r = core.buildSpec(args.brief || '', args.answers || {});
      return { readiness: r.readiness, open: r.open };
    }
    case 'brief_templates':
      return { templates: core.templates() };
    default:
      throw new Error('unknown tool: ' + name);
  }
}

function start() {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const reply = (result) => process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\n');
    const fail = (code, text) => process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code, message: text } }) + '\n');
    try {
      if (message.method === 'initialize') {
        reply({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'qk-4', version: '1.0.0' },
        });
      } else if (message.method === 'tools/list') {
        reply({ tools: TOOLS });
      } else if (message.method === 'tools/call') {
        const result = callTool(message.params.name, message.params.arguments);
        reply({ content: [{ type: 'text', text: JSON.stringify(result) }] });
      } else if (message.id !== undefined) {
        fail(-32601, 'method not found: ' + message.method);
      }
    } catch (err) {
      fail(-32000, err.message);
    }
  });
}

module.exports = { TOOLS, callTool, start };
