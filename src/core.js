'use strict';
/**
 * QK-4 core: turn a vague brief into the questions that should be answered
 * before anyone writes code.
 *
 * Everything here is deterministic and local. There is no model call and no
 * network: the same brief always produces the same questions, the same
 * coverage score and the same spec. That is the point — an agent (or a
 * human) can run it in CI, diff the output, and argue with a rule instead
 * of arguing with a black box.
 *
 * How it works:
 *   1. Split the brief into sentences.
 *   2. Score 12 decision dimensions (who is it for, what is out of scope,
 *      how does it fail, ...) by looking for evidence sentences.
 *   3. Lint for vague words ("fast", "simple", "soon") that hide decisions.
 *   4. Fire conditional questions for risky keywords (payment, login,
 *      upload, delete, ...) when the brief mentions the feature but not
 *      the detail that usually breaks it.
 *   5. Emit prioritised questions, each with a recommended default answer
 *      so "yes" is a complete reply.
 *   6. Fold answers back into a SPEC.md with settled decisions, explicit
 *      assumptions and the questions still open.
 */

const DIMENSIONS = [
  {
    id: 'user', label: 'Who it is for', weight: 10, risk: 'high',
    patterns: [/\b(users?|customers?|admins?|visitors?|members?|students?|teachers?|sellers?|buyers?|operators?|developers?|teams?|guests?|clients?|patients?|drivers?|managers?|owner|staff|employees?)\b/i],
    question: 'Who exactly will use this, and who will not?',
    why: 'Every later choice (permissions, wording, defaults) depends on the audience.',
    recommended: 'One named primary user group for v1; everyone else is out of scope.',
    options: ['One primary user group', 'Two groups with different permissions', 'Public, no account needed'],
  },
  {
    id: 'problem', label: 'Problem it solves', weight: 10, risk: 'high',
    patterns: [/\b(problem|pain|currently|today|manual(ly)?|takes? (too )?long|error[- ]prone|because|so that|in order to|frustrat\w*|complain\w*)\b/i],
    question: 'What happens today without this, and what does that cost?',
    why: 'Without the current pain there is no way to tell whether v1 worked.',
    recommended: 'Describe the current manual workaround and its cost in time or errors.',
    options: ['Replaces a manual process', 'Fixes a recurring error', 'New capability, no workaround exists'],
  },
  {
    id: 'scope-in', label: 'Scope: what is in', weight: 10, risk: 'high',
    patterns: [/\b(must|should|needs? to|will|can|able to|allows?|lets?|supports?|includes?)\b/i, /^[-*]\s/m],
    question: 'What is the smallest version that is still worth shipping?',
    why: 'A brief with no cut line grows until nothing ships.',
    recommended: 'One end-to-end happy path in v1; everything else is a follow-up.',
    options: ['One happy path end to end', 'Happy path plus admin view', 'Full feature set before launch'],
  },
  {
    id: 'scope-out', label: 'Scope: what is out', weight: 8, risk: 'high',
    patterns: [/\b(out of scope|not (in|part of)|won'?t|will not|no need|exclude[sd]?|later|phase 2|v2|non[- ]goal)\b/i],
    question: 'What is explicitly NOT in this version?',
    why: 'Unstated exclusions come back as "I thought that was included".',
    recommended: 'Name at least three tempting things that are out of v1.',
    options: ['Named exclusions listed', 'Anything not listed is out', 'Nothing excluded yet'],
  },
  {
    id: 'inputs', label: 'Inputs and where they come from', weight: 8, risk: 'medium',
    patterns: [/\b(input|form|upload|import|api|webhook|file|csv|json|paste|enter|submit|search|query|scan|photo|image|document)\b/i],
    question: 'What goes in, in what format, and who provides it?',
    why: 'Input shape decides validation, storage and half the error cases.',
    recommended: 'One input format for v1, validated at the boundary, bad input rejected with a clear message.',
    options: ['Typed in a form', 'Uploaded file', 'From an existing API or database'],
  },
  {
    id: 'outputs', label: 'Outputs and who sees them', weight: 8, risk: 'medium',
    patterns: [/\b(output|report|export|download|email|sms|notification|dashboard|page|screen|list|receipt|invoice|pdf|share|publish|display|show)\b/i],
    question: 'What comes out, where, and who can see it?',
    why: '"Show the result" hides format, audience and privacy decisions.',
    recommended: 'One output surface for v1, visible only to the person who created it unless stated.',
    options: ['On-screen only', 'Downloadable file', 'Sent to someone (email/SMS/link)'],
  },
  {
    id: 'data', label: 'Data kept, and for how long', weight: 8, risk: 'high',
    patterns: [/\b(store[sd]?|save[sd]?|database|record|history|keep|retain|retention|backup|archive|persist)\b/i],
    question: 'What data is stored, where, and when is it deleted?',
    why: 'Storage and retention are expensive to change after launch.',
    recommended: 'Store only what the feature needs; delete on request; state a retention period.',
    options: ['Nothing stored', 'Stored until the user deletes it', 'Stored for a fixed period, then deleted'],
  },
  {
    id: 'access', label: 'Access and permissions', weight: 8, risk: 'high',
    patterns: [/\b(login|log in|sign[- ]?in|account|password|permission|role|admin|private|public|invite|owner|access)\b/i],
    question: 'Who can do what, and what happens to everyone else?',
    why: 'Permission holes are the most common launch-day incident.',
    recommended: 'Deny by default; each role gets only the actions named in the brief.',
    options: ['No accounts, everything public', 'Accounts, own data only', 'Roles with different permissions'],
  },
  {
    id: 'edge', label: 'Edge cases and limits', weight: 8, risk: 'medium',
    patterns: [/\b(edge|empty|duplicate|limit|maximum|minimum|max|min|too (big|large|many)|invalid|already exists|zero|negative|unicode|timezone|concurrent|twice)\b/i],
    question: 'What are the limits, and what happens at them?',
    why: 'Empty, duplicate and oversized input are where first versions break.',
    recommended: 'State a numeric limit for every input and reject beyond it with a message, never silently truncate.',
    options: ['Hard limits with clear errors', 'Accept and trim', 'No limits in v1 (risk accepted)'],
  },
  {
    id: 'failure', label: 'Failure behaviour', weight: 8, risk: 'high',
    patterns: [/\b(fail\w*|error|offline|retry|timeout|unavailable|down|broken|fallback|recover\w*|rollback)\b/i],
    question: 'When something fails halfway, what does the user see and what state is left behind?',
    why: 'Partial failure is normal; undefined partial failure is a support ticket.',
    recommended: 'Fail visibly, keep the user input, allow retry, never report success for work that did not finish.',
    options: ['Retry automatically, then tell the user', 'Tell the user and keep their input', 'Queue it and finish later'],
  },
  {
    id: 'success', label: 'How success is measured', weight: 8, risk: 'medium',
    patterns: [/\b(success|measure|metric|target|goal|conversion|faster|reduce|increase|%|percent|within \d|under \d|at most|at least)\b/i],
    question: 'What number tells you this worked, and by when?',
    why: 'Without a target, "done" is an opinion.',
    recommended: 'One measurable target with a date, checked against the current baseline.',
    options: ['Time saved per use', 'Error or complaint rate', 'Adoption: people actually using it'],
  },
  {
    id: 'constraints', label: 'Deadline, budget and constraints', weight: 6, risk: 'medium',
    patterns: [/\b(deadline|by (mon|tue|wed|thu|fri|sat|sun|\d)|budget|free|must use|existing|legacy|no (new|extra)|only|constraint|launch|release)\b/i],
    question: 'What is fixed: deadline, budget, platform, existing systems?',
    why: 'A hidden constraint discovered late invalidates the design.',
    recommended: 'Name the one hard constraint and treat the rest as flexible.',
    options: ['Fixed deadline', 'Fixed budget or free tier only', 'Must fit an existing system'],
  },
];

/** Words that sound like decisions but are not. */
const VAGUE = [
  'fast', 'quick', 'quickly', 'simple', 'easy', 'easily', 'soon', 'later',
  'modern', 'nice', 'clean', 'smooth', 'seamless', 'robust', 'scalable',
  'secure', 'user-friendly', 'intuitive', 'powerful', 'flexible', 'efficient',
  'proper', 'properly', 'good', 'better', 'best', 'some', 'many', 'few',
  'etc', 'stuff', 'things', 'appropriate', 'reasonable', 'normal', 'standard',
  'as needed', 'if possible', 'ideally', 'probably', 'maybe', 'just',
];

/**
 * Conditional questions. A trigger fires when the brief mentions the feature
 * (`mention`) but not the detail that usually breaks it (`detail`).
 */
const TRIGGERS = [
  {
    id: 'payment-confirmation', risk: 'high',
    mention: /\b(pay|payment|checkout|price|charge|subscription|billing|invoice)\b/i,
    detail: /\b(webhook|refund|chargeback|verified payment|payment (is )?verified|pending payment)\b/i,
    question: 'How is a payment confirmed, and what happens on refund or a disputed charge?',
    why: 'A success page is not proof of payment; only a verified provider event is.',
    recommended: 'Mark paid only on a signed provider webhook; refunds reverse access automatically.',
    options: ['Webhook-verified only', 'Manual verification by an admin', 'Free for now, payment later'],
  },
  {
    id: 'auth-recovery', risk: 'high',
    mention: /\b(login|log in|sign[- ]?in|account|password|register|sign[- ]?up)\b/i,
    detail: /\b(reset|recover|forgot|verify|verification|otp|two[- ]factor|2fa|lockout)\b/i,
    question: 'How do people recover a lost password, and is the account verified?',
    why: 'Recovery is the first support request every account system gets.',
    recommended: 'Email verification plus a time-limited reset link; rate-limit attempts.',
    options: ['Email reset link', 'One-time code by email/SMS', 'Admin resets it manually'],
  },
  {
    id: 'upload-safety', risk: 'high',
    mention: /\b(upload|attach|photo|image|file|document|avatar)\b/i,
    detail: /\b(max|limit|mb|size|type|format|virus|scan|reject)\b/i,
    question: 'Which file types and sizes are allowed, and what happens to the rest?',
    why: 'Unbounded uploads are a storage bill and a security hole.',
    recommended: 'Allow-list of types, a stated size cap, reject everything else with a message.',
    options: ['Images only, capped size', 'Documents, capped size', 'Any file (risk accepted)'],
  },
  {
    id: 'delete-meaning', risk: 'medium',
    mention: /\b(delete|remove|erase|purge)\b/i,
    detail: /\b(soft|hard|trash|undo|restore|permanent|retention|backup)\b/i,
    question: 'Does delete mean gone forever, or recoverable for a while?',
    why: 'Users delete by accident; support cannot restore what was never kept.',
    recommended: 'Soft-delete with a restore window, then permanent removal.',
    options: ['Soft delete, restorable', 'Hard delete immediately', 'Admin-only delete'],
  },
  {
    id: 'realtime-need', risk: 'medium',
    mention: /\b(real[- ]?time|live|instant|chat|collaborat\w*|stream\w*)\b/i,
    detail: /\b(second|minute|poll|refresh|delay|latency|websocket|socket)\b/i,
    question: 'How fresh must "live" be: seconds, or is a refresh acceptable?',
    why: 'True real-time is a different architecture from polling every minute.',
    recommended: 'Poll or refresh on an interval unless sub-second updates are the product.',
    options: ['Sub-second, push updates', 'Updates within a minute', 'Refresh button is fine'],
  },
  {
    id: 'offline-behaviour', risk: 'medium',
    mention: /\b(mobile|app|phone|offline|field|on the go)\b/i,
    detail: /\b(offline|sync|queue|cache|connection|network)\b/i,
    question: 'What happens with no connection: block, queue, or work offline and sync?',
    why: 'Mobile users lose signal exactly when the data matters.',
    recommended: 'Queue writes locally and sync when back online; reads show last known data with a timestamp.',
    options: ['Works offline, syncs later', 'Read-only offline', 'Needs connection, says so clearly'],
  },
  {
    id: 'notification-rules', risk: 'medium',
    mention: /\b(email|sms|notification|notify|alert|reminder|message)\b/i,
    detail: /\b(opt[- ]?out|unsubscribe|frequency|quiet|spam|consent|template)\b/i,
    question: 'Who gets notified, how often, and how do they stop it?',
    why: 'Notification fatigue and spam rules kill otherwise good features.',
    recommended: 'One notification per event, user can turn each type off, no marketing without consent.',
    options: ['Transactional only', 'Digest at a set time', 'User chooses per type'],
  },
  {
    id: 'ai-fallback', risk: 'high',
    mention: /\b(ai|llm|gpt|chatbot|generate|model|prompt)\b/i,
    detail: /\b(fallback|cost|budget|limit|wrong|hallucinat\w*|review|approve|human)\b/i,
    question: 'When the model is wrong, slow or unavailable, what happens — and who pays per call?',
    why: 'Model output is a suggestion until a human or a check approves it.',
    recommended: 'Show model output as a draft a human approves; cap cost per user per day; plain fallback when down.',
    options: ['Draft, human approves', 'Auto-apply with undo', 'Answer only, nothing stored'],
  },
  {
    id: 'migration-plan', risk: 'high',
    mention: /\b(migrat\w*|move|switch|replace|import existing|legacy|old system)\b/i,
    detail: /\b(rollback|backup|downtime|parallel|verify|reconcile|cutover)\b/i,
    question: 'How is existing data moved, verified, and rolled back if it goes wrong?',
    why: 'Migrations fail on the data nobody looked at.',
    recommended: 'Dry-run on a copy, row counts reconciled, rollback path tested before cutover.',
    options: ['Big-bang with rollback plan', 'Run both in parallel', 'Start fresh, no migration'],
  },
  {
    id: 'language-support', risk: 'low',
    mention: /\b(language|translate|translation|bangla|bengali|arabic|spanish|french|hindi|urdu)\b/i,
    detail: /\b(rtl|right[- ]to[- ]left|locale|fallback|missing translation|date format|currency)\b/i,
    question: 'Which languages at launch, and what shows when a translation is missing?',
    why: 'Missing strings and date/currency formats are visible on day one.',
    recommended: 'Launch languages named; missing text falls back to the default language, never blank.',
    options: ['One language at launch', 'Two languages, full coverage', 'Machine translation, reviewed'],
  },
];

const TYPES = [
  ['bugfix', /\b(bug|broken|crash|fix|regression|not working|error when)\b/i],
  ['migration', /\b(migrat\w*|move from|switch from|replace|legacy)\b/i],
  ['api', /\b(api|endpoint|webhook|sdk|integration|rest|graphql)\b/i],
  ['automation', /\b(automat\w*|schedule|cron|every (day|hour|week)|background job|sync)\b/i],
  ['data', /\b(report|dashboard|analytics|export|import|csv|spreadsheet|metrics)\b/i],
  ['ui', /\b(page|screen|form|button|design|layout|landing|website|app)\b/i],
  ['feature', /\b(add|build|create|feature|allow|support)\b/i],
];

const TECH = [
  'react', 'vue', 'angular', 'svelte', 'next.js', 'node', 'python', 'django',
  'laravel', 'php', 'wordpress', 'postgres', 'mysql', 'sqlite', 'mongodb',
  'redis', 'firebase', 'supabase', 'aws', 'vercel', 'cloudflare', 'docker',
  'kubernetes', 'android', 'ios', 'flutter', 'react native', 'stripe',
  'paypal', 'bkash', 'nagad', 'openai', 'claude', 'gemini', 'telegram',
  'whatsapp', 'github', 'gitlab', 'shopify', 'woocommerce',
];

function splitSentences(text) {
  // Join wrapped lines first: a newline that is not a list item, heading or
  // paragraph break is just wrapping, not a sentence boundary.
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const joined = [];
  for (const line of lines) {
    const prev = joined[joined.length - 1];
    if (prev && line.trim() && !/^\s*([-*#>]|\d+[.)])\s/.test(line) &&
        !/[.!?:]$/.test(prev.trim()) && !/^\s*#/.test(prev)) {
      joined[joined.length - 1] = prev.trim() + ' ' + line.trim();
    } else joined.push(line);
  }
  return joined.join('\n')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[-*#>\s]+/, '').trim())
    .filter((s) => s.length > 2);
}

function titleOf(text) {
  const line = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || 'Untitled brief';
  return line.replace(/^#+\s*/, '').slice(0, 90);
}

function classify(text) {
  let best = 'feature';
  let bestScore = 0;
  for (const [name, pattern] of TYPES) {
    const hits = (String(text).match(new RegExp(pattern.source, 'gi')) || []).length;
    if (hits > bestScore) { best = name; bestScore = hits; }
  }
  return best;
}

function findVague(text, sentences) {
  const found = [];
  for (const term of VAGUE) {
    const re = new RegExp('\\b' + term.replace(/[-\s]/g, '[-\\s]') + '\\b', 'gi');
    const hits = String(text).match(re);
    if (!hits) continue;
    const context = sentences.find((s) => re.test(s)) || '';
    found.push({ term, count: hits.length, context: context.slice(0, 140) });
  }
  return found.sort((a, b) => b.count - a.count);
}

function extractConstraints(sentences) {
  return sentences
    .filter((s) => /\b(must|never|always|only|at most|at least|no more than|required|forbidden|do not|don't)\b/i.test(s))
    .slice(0, 12);
}

function extractNumbers(text) {
  const out = [];
  const re = /\b\d[\d,]*(?:\.\d+)?\s?(?:%|percent|seconds?|minutes?|hours?|days?|weeks?|months?|users?|items?|mb|gb|tk|taka|usd|\$|৳)?\b/gi;
  for (const m of String(text).matchAll(re)) {
    const value = m[0].trim();
    if (value && !out.includes(value)) out.push(value);
    if (out.length >= 15) break;
  }
  return out;
}

function extractTech(text) {
  const lower = String(text).toLowerCase();
  return TECH.filter((t) => lower.includes(t));
}

const RISK_ORDER = { high: 0, medium: 1, low: 2 };

/**
 * Analyse a brief. Returns coverage per dimension, vague-word lint,
 * extracted constraints/numbers/tech, and the prioritised question list.
 */
function analyzeBrief(text) {
  const brief = String(text || '').trim();
  if (!brief) throw new Error('brief text is required');
  // A heading is a title, not evidence for any dimension.
  const body = brief.replace(/^#[^\n]*\n?/, '');
  const sentences = splitSentences(body);

  const dimensions = DIMENSIONS.map((dim) => {
    const evidence = sentences.filter((s) => dim.patterns.some((p) => p.test(s)));
    const status = evidence.length >= 2 ? 'covered' : evidence.length === 1 ? 'weak' : 'missing';
    return {
      id: dim.id, label: dim.label, weight: dim.weight, risk: dim.risk,
      status, evidence: evidence.slice(0, 3).map((s) => s.slice(0, 160)),
    };
  });

  const totalWeight = dimensions.reduce((sum, d) => sum + d.weight, 0);
  const earned = dimensions.reduce(
    (sum, d) => sum + d.weight * (d.status === 'covered' ? 1 : d.status === 'weak' ? 0.5 : 0), 0);
  const coverage = Math.round((earned / totalWeight) * 100);

  const questions = [];
  for (const dim of DIMENSIONS) {
    const found = dimensions.find((d) => d.id === dim.id);
    if (found.status === 'covered') continue;
    questions.push({
      id: 'q-' + dim.id, kind: 'dimension', dimension: dim.id,
      risk: found.status === 'missing' ? dim.risk : 'low',
      question: dim.question, why: dim.why,
      recommended: dim.recommended, options: dim.options,
      evidence: found.evidence,
    });
  }
  const firedTriggers = [];
  for (const trigger of TRIGGERS) {
    if (!trigger.mention.test(brief) || trigger.detail.test(brief)) continue;
    firedTriggers.push(trigger.id);
    questions.push({
      id: 'q-' + trigger.id, kind: 'trigger', dimension: null,
      risk: trigger.risk, question: trigger.question, why: trigger.why,
      recommended: trigger.recommended, options: trigger.options, evidence: [],
    });
  }
  questions.sort((a, b) =>
    RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || a.id.localeCompare(b.id));

  const vague = findVague(brief, sentences);
  const readiness = readinessOf(coverage, questions, {}, dimensions);

  return {
    title: titleOf(brief),
    type: classify(brief),
    words: brief.split(/\s+/).filter(Boolean).length,
    sentences: sentences.length,
    coverage,
    dimensions,
    vague,
    constraints: extractConstraints(sentences),
    numbers: extractNumbers(brief),
    tech: extractTech(brief),
    triggers: firedTriggers,
    questions,
    readiness,
  };
}

/**
 * Readiness gate. `answers` maps question id -> answer text, or the string
 * "default" (or true) to accept the recommended answer.
 */
function readinessOf(coverage, questions, answers, dimensions = []) {
  const answered = questions.filter((q) => isAnswered(answers[q.id]));
  const blockers = questions.filter((q) => q.risk === 'high' && !isAnswered(answers[q.id]));
  const questionScore = questions.length
    ? Math.round((answered.length / questions.length) * 100) : 100;
  // Answering a dimension question decides that dimension, so effective
  // coverage rises; each still-open high-risk question then costs 5 points.
  // The verdict is separate from the score: one open blocker is not-ready
  // however good the rest of the brief is.
  let effective = coverage;
  if (dimensions.length) {
    const totalWeight = dimensions.reduce((sum, d) => sum + d.weight, 0);
    const answeredDims = new Set(
      answered.filter((q) => q.dimension).map((q) => q.dimension));
    const earned = dimensions.reduce((sum, d) => sum + d.weight *
      (answeredDims.has(d.id) || d.status === 'covered' ? 1
        : d.status === 'weak' ? 0.5 : 0), 0);
    effective = Math.round((earned / totalWeight) * 100);
  }
  const score = Math.max(0, effective - blockers.length * 5);
  const verdict = blockers.length
    ? 'not-ready'
    : score >= 80 ? 'ready' : 'ready-with-assumptions';
  return {
    score, coverage, questionScore, verdict,
    answered: answered.length, totalQuestions: questions.length,
    blockers: blockers.map((q) => ({ id: q.id, question: q.question })),
  };
}

function isAnswered(value) {
  return value === true || (typeof value === 'string' && value.trim().length > 0);
}

function answerText(question, value) {
  if (value === true || value === 'default' || value === 'yes') {
    return { text: question.recommended, assumed: true };
  }
  return { text: String(value).trim(), assumed: false };
}

/**
 * Fold answers into a spec. Unanswered questions stay visible as open
 * questions — they are never silently dropped.
 */
function buildSpec(text, answers = {}) {
  const analysis = analyzeBrief(text);
  const settled = [];
  const assumptions = [];
  const open = [];
  for (const q of analysis.questions) {
    const value = answers[q.id];
    if (isAnswered(value)) {
      const answer = answerText(q, value);
      (answer.assumed ? assumptions : settled).push({ id: q.id, question: q.question, answer: answer.text });
    } else {
      open.push({ id: q.id, risk: q.risk, question: q.question, recommended: q.recommended });
    }
  }
  const readiness = readinessOf(
    analysis.coverage, analysis.questions, answers, analysis.dimensions);
  const covered = analysis.dimensions.filter((d) => d.status !== 'missing');

  const lines = [];
  lines.push('# Spec: ' + analysis.title, '');
  lines.push('Type: ' + analysis.type + ' · Brief coverage: ' + analysis.coverage +
    '/100 · Readiness: ' + readiness.score + '/100 (' + readiness.verdict + ')', '');
  lines.push('## Brief', '', String(text).trim(), '');
  if (analysis.constraints.length) {
    lines.push('## Constraints stated in the brief', '');
    for (const c of analysis.constraints) lines.push('- ' + c);
    lines.push('');
  }
  lines.push('## What the brief already decides', '');
  if (covered.length) {
    for (const d of covered) {
      lines.push('- **' + d.label + '** (' + d.status + ')' +
        (d.evidence[0] ? ': ' + d.evidence[0] : ''));
    }
  } else lines.push('- Nothing yet. Answer the questions below first.');
  lines.push('');
  lines.push('## Decisions', '');
  if (settled.length) {
    for (const s of settled) lines.push('- **' + s.question + '** ' + s.answer);
  } else lines.push('- No decisions recorded yet.');
  lines.push('');
  lines.push('## Assumptions (recommended defaults accepted)', '');
  if (assumptions.length) {
    for (const a of assumptions) lines.push('- **' + a.question + '** ' + a.answer);
  } else lines.push('- None. Every answer above was given explicitly.');
  lines.push('');
  lines.push('## Open questions', '');
  if (open.length) {
    for (const o of open) {
      lines.push('- [' + o.risk + '] **' + o.question + '** Recommended: ' + o.recommended);
    }
  } else lines.push('- None. Every generated question has an answer.');
  lines.push('');
  lines.push('## Acceptance checks', '');
  for (const check of acceptanceChecks(analysis, settled, assumptions)) lines.push('- [ ] ' + check);
  lines.push('');
  if (analysis.vague.length) {
    lines.push('## Vague words to pin down', '');
    for (const v of analysis.vague.slice(0, 10)) {
      lines.push('- "' + v.term + '" ×' + v.count + (v.context ? ' — ' + v.context : ''));
    }
    lines.push('');
  }
  lines.push('---', 'Generated by QK-4. Open questions are listed, not hidden: ' +
    'build only what is decided above, and treat assumptions as changeable.');

  return { markdown: lines.join('\n') + '\n', analysis, settled, assumptions, open, readiness };
}

function acceptanceChecks(analysis, settled, assumptions) {
  const checks = [];
  const decided = new Set([...settled, ...assumptions].map((s) => s.id));
  const coveredIds = new Set(
    analysis.dimensions.filter((d) => d.status === 'covered').map((d) => d.id));
  if (coveredIds.has('scope-in') || decided.has('q-scope-in')) {
    checks.push('The v1 happy path works end to end for the named primary user.');
  }
  if (coveredIds.has('scope-out') || decided.has('q-scope-out')) {
    checks.push('Nothing on the out-of-scope list was built.');
  }
  if (decided.has('q-edge') || coveredIds.has('edge')) {
    checks.push('Empty, duplicate and over-limit input are rejected with a clear message.');
  }
  if (decided.has('q-failure') || coveredIds.has('failure')) {
    checks.push('A forced failure mid-flow leaves no half-finished state and never reports false success.');
  }
  if (decided.has('q-access') || coveredIds.has('access')) {
    checks.push('A user without permission cannot reach the data or the action, tested directly.');
  }
  if (decided.has('q-payment-confirmation')) {
    checks.push('Paid state changes only on a verified provider event, never on a success page.');
  }
  if (decided.has('q-success') || coveredIds.has('success')) {
    checks.push('The success number is measured against the baseline named in the brief.');
  }
  if (!checks.length) checks.push('Answer the open questions, then write acceptance checks from the decisions.');
  return checks;
}

const TEMPLATES = [
  {
    id: 'feature', name: 'New feature',
    body: [
      '# Feature: <name>', '',
      'Users: <who, and who not>. Today they <current workaround>, which costs <time/errors>.',
      'V1 must: <one happy path>. Out of scope: <three tempting things>.',
      'Input: <format, from whom>. Output: <where, who sees it>.',
      'Data kept: <what, how long>. Access: <who can do what>.',
      'Limits: <numeric caps>. On failure: <what the user sees, what state remains>.',
      'Success: <number> by <date>. Constraint: <deadline/budget/platform>.',
    ].join('\n'),
  },
  {
    id: 'bugfix', name: 'Bug report',
    body: [
      '# Bug: <one line>', '',
      'Who hits it: <user group>. Steps: <exact steps>. Expected: <...>. Actual: <...>.',
      'How often: <always/sometimes, since when>. Workaround today: <...>.',
      'Out of scope: <nearby issues not in this fix>.',
      'On failure of the fix: <rollback>. Success: <the failing case passes, no regression in X>.',
    ].join('\n'),
  },
  {
    id: 'api', name: 'API / integration',
    body: [
      '# Integration: <system>', '',
      'Consumers: <who calls it>. Input: <payload, auth>. Output: <response, errors>.',
      'Limits: <rate, size>. Retries: <idempotency, timeout>.',
      'Data kept: <logs, retention>. Access: <keys, scopes>.',
      'Out of scope: <endpoints not in v1>. Success: <latency/error target> by <date>.',
    ].join('\n'),
  },
  {
    id: 'automation', name: 'Automation / scheduled job',
    body: [
      '# Automation: <name>', '',
      'Runs: <when, how often>. Input: <source>. Output: <where, who is notified>.',
      'Today a person does this by <manual steps>, costing <time>.',
      'On failure: <retry, alert whom, partial state>. Limits: <volume, runtime>.',
      'Out of scope: <cases a human still handles>. Success: <runs clean for N days>.',
    ].join('\n'),
  },
];

function templates() {
  return TEMPLATES.map((t) => ({ ...t }));
}

module.exports = {
  analyzeBrief, buildSpec, templates, readinessOf,
  DIMENSIONS, TRIGGERS, VAGUE,
};
