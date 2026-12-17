'use strict';
// One exam: exams/<name>.md -> a graded Canvas New Quiz.
//
// The front matter holds the settings, the text the instructions for students, and the ```text blocks
// the questions, in the Test jezelf format plus the fields and types only an exam has (lib/quiz.js).
// Dates and the access code are never in the file: they come with the publish (exam-publish.json and
// EXAM_ACCESS_CODE), so they don't end up in a repository.

const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');
const MarkdownIt = require('markdown-it');
const { parseQuiz, buildItem, sectionLinker } = require('./quiz');

const EXAMS_DIR = 'exams';
const RESULTS = ['none', 'score', 'after-each', 'after-last'];
const KEEP = ['highest', 'latest', 'average', 'first'];
const CALCULATORS = ['none', 'basic', 'scientific'];
const KNOWN = new Set(['title', 'group', 'points', 'attempts', 'keep', 'timeLimit', 'shuffleQuestions', 'shuffleAnswers',
  'oneAtATime', 'backtracking', 'calculator', 'results']);

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
const isQuestionFence = (t) => t.type === 'fence' && /^\s*(Sectie|Type)\s*:/.test(t.content);

/** exams/x.md, x.md or a path into exams/ -> { rel: "exams/x.md", abs }; null when it isn't an exam. */
function examPath(root, arg) {
  const rel = String(arg || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const name = rel.startsWith(`${EXAMS_DIR}/`) ? rel.slice(EXAMS_DIR.length + 1) : rel;
  if (!/^[a-z0-9][a-z0-9._-]*\.md$/i.test(name)) return null;
  return { rel: `${EXAMS_DIR}/${name}`, abs: path.join(root, EXAMS_DIR, name) };
}

/** Read and validate one exam. Problems stop a publish; warnings don't. */
function readExam(root, rel, raw = fs.readFileSync(path.join(root, rel), 'utf8')) {
  const problems = [];
  const warnings = [];
  let fm = {};
  let body = raw;
  try {
    const parsed = matter(raw);
    fm = parsed.data || {};
    body = parsed.content;
  } catch (err) {
    problems.push(`${rel}: the front matter can't be read (${err.message})`);
  }
  for (const key of Object.keys(fm)) if (!KNOWN.has(key)) warnings.push(`${rel}: unknown setting "${key}" is ignored`);
  const settings = readSettings(fm, rel, problems);

  // The question blocks are the questions; everything else is the instructions.
  const tokens = md.parse(body, {});
  const texts = tokens.filter(isQuestionFence).map((t) => t.content);
  const lines = body.split('\n');
  const skip = new Set();
  for (const t of tokens.filter(isQuestionFence)) for (let l = t.map[0]; l < t.map[1]; l++) skip.add(l);
  const instructions = lines.filter((_, i) => !skip.has(i)).join('\n').trim();

  const quiz = parseQuiz({ key: rel, title: settings.title, texts, where: `${rel}`, exam: true, file: rel });
  problems.push(...quiz.problems);
  for (const q of quiz.questions) {
    if (q.type === 'hotspot' && q.exam.image && !q.exam.image.includes('..') && !fs.existsSync(path.join(root, EXAMS_DIR, q.exam.image))) {
      problems.push(`${rel}: Afbeelding ${q.exam.image} is not in ${EXAMS_DIR}/`);
    }
  }
  return { rel, settings, instructions, quiz, problems, warnings };
}

function readSettings(fm, rel, problems) {
  const bad = (key, what) => problems.push(`${rel}: ${key} ${what}`);
  const bool = (key, def) => {
    if (fm[key] === undefined) return def;
    if (typeof fm[key] !== 'boolean') bad(key, 'must be true or false');
    return fm[key] === true;
  };
  const oneOf = (key, list, def) => {
    if (fm[key] === undefined) return def;
    if (!list.includes(fm[key])) bad(key, `must be one of ${list.join(', ')}`);
    return list.includes(fm[key]) ? fm[key] : def;
  };
  const title = typeof fm.title === 'string' ? fm.title.trim() : '';
  if (!title) bad('title', 'is missing');
  let attempts = 1;
  if (fm.attempts !== undefined) {
    if (fm.attempts === 'onbeperkt' || fm.attempts === 0) attempts = null;
    else if (Number.isInteger(fm.attempts) && fm.attempts >= 1) attempts = fm.attempts;
    else bad('attempts', 'must be a whole number from 1, or "onbeperkt"');
  }
  let timeLimit = null;
  if (fm.timeLimit !== undefined && fm.timeLimit !== null) {
    if (Number.isInteger(fm.timeLimit) && fm.timeLimit >= 1 && fm.timeLimit <= 24 * 60) timeLimit = fm.timeLimit;
    else bad('timeLimit', 'must be a number of minutes from 1 to 1440');
  }
  let points = null;
  if (fm.points !== undefined && fm.points !== null) {
    if (typeof fm.points === 'number' && fm.points > 0) points = fm.points;
    else bad('points', 'must be a number above 0');
  }
  if (fm.group !== undefined && fm.group !== null && (typeof fm.group !== 'string' || !fm.group.trim())) bad('group', 'must be a name');
  return {
    title,
    group: typeof fm.group === 'string' && fm.group.trim() ? fm.group.trim() : null,
    points,
    attempts,
    keep: oneOf('keep', KEEP, 'highest'),
    timeLimit,
    shuffleQuestions: bool('shuffleQuestions', false),
    shuffleAnswers: bool('shuffleAnswers', false),
    oneAtATime: bool('oneAtATime', false),
    backtracking: bool('backtracking', true),
    calculator: oneOf('calculator', CALCULATORS, 'none'),
    results: oneOf('results', RESULTS, 'score'),
  };
}

// What students see after they hand in (New Quizzes "Restrict student result view").
function resultView(results) {
  switch (results) {
    case 'after-each':
      return { result_view_restricted: false };
    case 'after-last':
      return {
        result_view_restricted: true,
        display_points_awarded: true,
        display_points_possible: true,
        display_items: true,
        display_item_response: true,
        display_item_response_qualifier: 'after_last_attempt',
        display_item_response_correctness: true,
        display_item_response_correctness_qualifier: 'after_last_attempt',
        display_item_correct_answer: true,
        display_item_feedback: true,
      };
    case 'none':
      return {
        result_view_restricted: true,
        display_points_awarded: false,
        display_points_possible: false,
        display_items: false,
      };
    default: // score
      return {
        result_view_restricted: true,
        display_points_awarded: true,
        display_points_possible: true,
        display_items: false,
      };
  }
}

/**
 * The New Quiz and its items. o.publish: { unlockAt, dueAt, lockAt } (null clears), o.accessCode,
 * o.imageUrl(rel) for hot spot images (the Canvas address, once uploaded).
 */
function buildExamPayload(exam, o = {}) {
  const s = exam.settings;
  const opts = {
    pointsPerQuestion: 1,
    shuffleChoices: s.shuffleAnswers,
    multiAnswerScoring: 'PartialScore',
    matchingScoring: 'PartialDeep',
    addAnswerHint: true,
    imageUrl: o.imageUrl,
  };
  const linkSections = sectionLinker(() => null); // no links from an exam to the course
  const items = exam.quiz.questions.map((q, i) => buildItem(q, { seed: exam.rel, position: i + 1, opts, linkSections }));
  const sum = items.reduce((n, it) => n + it.item.points_possible, 0);
  const quiz = {
    title: s.title,
    instructions: exam.instructions ? md.render(exam.instructions) : '',
    points_possible: s.points || Math.max(1, sum),
    grading_type: 'points',
    quiz_settings: {
      calculator_type: s.calculator,
      one_at_a_time_type: s.oneAtATime ? 'question' : 'none',
      allow_backtracking: s.backtracking,
      shuffle_answers: s.shuffleAnswers,
      shuffle_questions: s.shuffleQuestions,
      has_time_limit: s.timeLimit !== null,
      session_time_limit_in_seconds: s.timeLimit === null ? null : s.timeLimit * 60,
      require_student_access_code: !!o.accessCode,
      student_access_code: o.accessCode || null,
      multiple_attempts: s.attempts === 1
        ? { multiple_attempts_enabled: false, attempt_limit: true, max_attempts: 1, score_to_keep: s.keep, cooling_period: false }
        : { multiple_attempts_enabled: true, attempt_limit: s.attempts !== null, max_attempts: s.attempts, score_to_keep: s.keep, cooling_period: false },
      result_view_settings: resultView(s.results),
    },
  };
  if (o.publish) {
    for (const [key, field] of [['unlockAt', 'unlock_at'], ['dueAt', 'due_at'], ['lockAt', 'lock_at']]) {
      if (key in o.publish) quiz[field] = o.publish[key] || null;
    }
  }
  return { quiz, items };
}

/** exam-publish.json: { unlockAt, dueAt, lockAt } as ISO 8601 or null. */
function readPublishFile(root) {
  const file = path.join(root, 'exam-publish.json');
  if (!fs.existsSync(file)) return {};
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = {};
  for (const key of ['unlockAt', 'dueAt', 'lockAt']) {
    if (!(key in data)) continue;
    const v = data[key];
    if (v !== null && (typeof v !== 'string' || Number.isNaN(Date.parse(v)))) throw new Error(`exam-publish.json: ${key} must be a date (ISO 8601) or null`);
    out[key] = v;
  }
  return out;
}

module.exports = { EXAMS_DIR, examPath, readExam, buildExamPayload, readPublishFile, resultView };
