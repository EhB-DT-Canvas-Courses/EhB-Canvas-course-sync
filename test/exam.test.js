'use strict';
// Exams (exams/<name>.md): the settings, the four exam-only question types, Punten and the payload.
// No Canvas here; test/examsync.test.js sends exams to the fake Canvas.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readExam, buildExamPayload, examPath, resultView } = require('../lib/exam');
const { parseQuiz, compileFormula, parseZone } = require('../lib/quiz');

const block = (q) => `\`\`\`text\n${q.trim()}\n\`\`\`\n`;
const FM = '---\ntitle: Examen januari\n---\n\n';

function exam(text, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-test-'));
  fs.mkdirSync(path.join(root, 'exams', 'images'), { recursive: true });
  fs.writeFileSync(path.join(root, 'exams', 'x.md'), text);
  for (const [rel, data] of Object.entries(files)) fs.writeFileSync(path.join(root, rel), data);
  try {
    return readExam(root, 'exams/x.md');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const entry = (e, n = 0) => buildExamPayload(e, { imageUrl: (rel) => `https://quiz.example/${rel}` }).items[n].item;

const MC = block('Type: meerkeuze\nPunten: 2\nVraag: Wat is 2 + 2?\nOpties:\nA. 3\nB. 4\nJuist: B');

test('settings: defaults, every setting, and the instructions without the questions', () => {
  const d = exam(`${FM}Lees **goed**.\n\n${MC}\nSucces!\n`);
  assert.deepStrictEqual(d.problems, []);
  assert.deepStrictEqual(d.settings, {
    title: 'Examen januari', group: null, points: null, attempts: 1, keep: 'highest', timeLimit: null,
    shuffleQuestions: false, shuffleAnswers: false, oneAtATime: false, backtracking: true, calculator: 'none', results: 'score',
  });
  const { quiz } = buildExamPayload(d);
  assert.strictEqual(quiz.instructions, '<p>Lees <strong>goed</strong>.</p>\n<p>Succes!</p>\n');
  assert.strictEqual(quiz.points_possible, 2, 'the sum of Punten');
  assert.deepStrictEqual(quiz.quiz_settings.multiple_attempts, {
    multiple_attempts_enabled: false, attempt_limit: true, max_attempts: 1, score_to_keep: 'highest', cooling_period: false,
  });
  assert.strictEqual(quiz.quiz_settings.require_student_access_code, false);
  assert.strictEqual(quiz.quiz_settings.has_time_limit, false);
  assert.ok(!('due_at' in quiz) && !('unlock_at' in quiz), 'no dates unless given');

  const all = exam(`---\ntitle: T\ngroup: Examens\npoints: 20\nattempts: 3\nkeep: latest\ntimeLimit: 90\nshuffleQuestions: true\nshuffleAnswers: true\n`
    + `oneAtATime: true\nbacktracking: false\ncalculator: scientific\nresults: none\n---\n\n${MC}`);
  assert.deepStrictEqual(all.problems, []);
  const s = buildExamPayload(all, { accessCode: 'k3y', publish: { unlockAt: '2027-01-20T08:00:00Z', dueAt: null } }).quiz;
  assert.strictEqual(s.points_possible, 20, 'points overrides the sum');
  assert.strictEqual(s.unlock_at, '2027-01-20T08:00:00Z');
  assert.strictEqual(s.due_at, null, 'null clears a date');
  assert.ok(!('lock_at' in s), 'a date not given is left alone');
  assert.deepStrictEqual(s.quiz_settings, {
    calculator_type: 'scientific', one_at_a_time_type: 'question', allow_backtracking: false, shuffle_answers: true, shuffle_questions: true,
    has_time_limit: true, session_time_limit_in_seconds: 5400, require_student_access_code: true, student_access_code: 'k3y',
    multiple_attempts: { multiple_attempts_enabled: true, attempt_limit: true, max_attempts: 3, score_to_keep: 'latest', cooling_period: false },
    result_view_settings: resultView('none'),
  });
  assert.strictEqual(exam(`---\ntitle: T\nattempts: onbeperkt\n---\n\n${MC}`).settings.attempts, null);
});

test('wrong settings are problems; unknown ones are warnings', () => {
  const d = exam(`---\ngroup: ''\nattempts: -1\ntimeLimit: 2000\nresults: altijd\nshuffleAnswers: ja\npoints: 0\nduur: 3\n---\n\n${MC}`);
  assert.deepStrictEqual(d.problems.map((p) => p.replace('exams/x.md: ', '')), [
    'title is missing',
    'attempts must be a whole number from 1, or "onbeperkt"',
    'timeLimit must be a number of minutes from 1 to 1440',
    'points must be a number above 0',
    'group must be a name',
    'shuffleAnswers must be true or false',
    'results must be one of none, score, after-each, after-last',
  ]);
  assert.deepStrictEqual(d.warnings, ['exams/x.md: unknown setting "duur" is ignored']);
});

test('an exam needs no feedback; a Test jezelf still does', () => {
  assert.deepStrictEqual(exam(FM + MC).problems, []);
  const tj = parseQuiz({ key: 'a.md#t', title: 'T', where: 'a.md', texts: ['Type: meerkeuze\nVraag: Wat?\nOpties:\nA. x\nB. y\nJuist: B'] });
  assert.deepStrictEqual(tj.problems, ['a.md, question 1: Feedback A is missing', 'a.md, question 1: Feedback B is missing']);
});

test('the four exam-only types are refused in a Test jezelf, Punten is ignored there', () => {
  for (const type of ['open vraag', 'bestand', 'hotspot', 'formule']) {
    const q = parseQuiz({ key: 'a.md#t', title: 'T', where: 'a.md', texts: [`Type: ${type}\nVraag: Wat?\nFeedback: f`] });
    assert.deepStrictEqual(q.problems, [`a.md, question 1: type "${type}" only works in an exam (exams/), not in a Test jezelf`]);
  }
  const tj = parseQuiz({ key: 'a.md#t', title: 'T', where: 'a.md', texts: ['Type: juist/fout\nVraag: Wat?\nJuist: juist\nFeedback: f\nPunten: 5'] });
  assert.strictEqual(tj.questions[0].exam, undefined, 'Punten is no field outside exams');
});

test('Punten: a number above 0, with a decimal comma', () => {
  const d = exam(FM + block('Type: juist/fout\nPunten: 1,5\nVraag: Wat?\nJuist: juist'));
  assert.strictEqual(entry(d).points_possible, 1.5);
  assert.match(exam(FM + block('Type: juist/fout\nPunten: nul\nVraag: Wat?\nJuist: juist')).problems[0], /Punten "nul" must be a number above 0/);
});

test('open vraag -> essay, with word limits and notes for the grader', () => {
  const d = exam(FM + block('Type: open vraag\nPunten: 5\nVraag: Leg **recursie** uit.\nWoorden: 50 tot 300\nBeoordeling: Basisgeval en recursieve stap.'));
  assert.deepStrictEqual(d.problems, []);
  const it = entry(d);
  assert.strictEqual(it.points_possible, 5);
  assert.deepStrictEqual({ slug: it.entry.interaction_type_slug, data: it.entry.interaction_data, scoring: it.entry.scoring_data, algorithm: it.entry.scoring_algorithm }, {
    slug: 'essay',
    data: { rce: true, essay: null, word_count: true, file_upload: false, spell_check: true, word_limit_enabled: true, word_limit_min: '50', word_limit_max: '300' },
    scoring: { value: 'Basisgeval en recursieve stap.' },
    algorithm: 'None',
  });
  assert.strictEqual(it.entry.item_body, '<p>Leg <strong>recursie</strong> uit.</p>');
  const max = entry(exam(FM + block('Type: open vraag\nVraag: Wat?\nWoorden: tot 100')));
  assert.strictEqual(max.entry.interaction_data.word_limit_max, '100');
  assert.match(exam(FM + block('Type: open vraag\nVraag: Wat?\nWoorden: 300 tot 50')).problems[0], /minimum is above the maximum/);
});

test('bestand -> file-upload, with the number of files and the types', () => {
  const it = entry(exam(FM + block('Type: bestand\nVraag: Lever in.\nBestanden: 2\nBestandstypes: .pdf, DOCX')));
  assert.strictEqual(it.entry.interaction_type_slug, 'file-upload');
  assert.deepStrictEqual(it.entry.interaction_data, { files_count: '2', restrict_count: true });
  assert.deepStrictEqual(it.entry.properties, { allowed_types: '.pdf,.docx', restrict_types: true });
  const free = entry(exam(FM + block('Type: bestand\nVraag: Lever in.')));
  assert.deepStrictEqual(free.entry.properties, { allowed_types: '', restrict_types: false });
  assert.match(exam(FM + block('Type: bestand\nVraag: Lever in.\nBestandstypes: p d f')).problems[0], /"p d f" is not a file extension/);
});

test('hotspot -> hot-spot, zones in % of the image, the image must exist in exams/images', () => {
  const q = 'Type: hotspot\nVraag: Klik op de router.\nAfbeelding: images/net.png\nZone: rechthoek 30 40 10 20';
  const d = exam(FM + block(q), { 'exams/images/net.png': 'png' });
  assert.deepStrictEqual(d.problems, []);
  const it = entry(d);
  assert.strictEqual(it.entry.interaction_type_slug, 'hot-spot');
  assert.deepStrictEqual(it.entry.interaction_data, { image_url: 'https://quiz.example/images/net.png' });
  assert.deepStrictEqual(it.entry.scoring_data.value, { type: 'square', coordinates: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }] });
  assert.deepStrictEqual(parseZone('ovaal 0 0 50 50'), { type: 'oval', coordinates: [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }] });
  assert.deepStrictEqual(parseZone('veelhoek 10,10 50,10 30,40').coordinates.length, 3);
  for (const bad of ['rechthoek 10 20 30', 'rechthoek 10 20 10 40', 'veelhoek 10,10 20,20', 'cirkel 1 2 3 4', 'rechthoek 0 0 101 50']) {
    assert.strictEqual(parseZone(bad), null, bad);
  }
  assert.match(exam(FM + block(q)).problems[0], /Afbeelding images\/net.png is not in exams\//);
  assert.match(exam(FM + block(q.replace('images/net.png', '../secret.png'))).problems[0], /must be an image in exams\/images/);
});

test('formule -> formula: the tool works out the answers, the same ones every time', () => {
  const q = 'Type: formule\nPunten: 2\nVraag: Bereken 2 * [x] + [y].\nFormule: 2 * x + y\nVariabelen:\n- x: 1 tot 10, 0 decimalen\n- y: 0 tot 5, 1 decimalen\nMarge: 1 %\nOplossingen: 5';
  const d = exam(FM + block(q));
  assert.deepStrictEqual(d.problems, []);
  const value = entry(d).entry.scoring_data.value;
  assert.strictEqual(value.formula, '2 * x + y');
  assert.deepStrictEqual(value.numeric, { type: 'marginOfError', margin: '1', margin_type: 'percent' });
  assert.deepStrictEqual(value.variables, [{ name: 'x', min: '1', max: '10', precision: 0 }, { name: 'y', min: '0', max: '5', precision: 1 }]);
  assert.strictEqual(value.generated_solutions.length, 5);
  for (const s of value.generated_solutions) {
    const v = Object.fromEntries(s.inputs.map((i) => [i.name, Number(i.value)]));
    assert.ok(Number.isInteger(v.x) && v.x >= 1 && v.x <= 10);
    assert.ok(v.y >= 0 && v.y <= 5 && Math.round(v.y * 10) === v.y * 10);
    assert.strictEqual(Number(s.output), Math.round((2 * v.x + v.y) * 1e6) / 1e6);
  }
  assert.deepStrictEqual(entry(exam(FM + block(q))).entry.scoring_data.value, value, 'deterministic');

  assert.match(exam(FM + block(q.replace('2 * x + y', '2 * x + z'))).problems.join(), /Formule uses z, which is not under Variabelen/);
  assert.match(exam(FM + block(q.replace('2 * x + y', '2 * (x + y'))).problems.join(), /Formule "2 \* \(x \+ y"/);
  assert.match(exam(FM + block(q.replace('[y]', 'y'))).problems.join(), /Vraag doesn't show \[y\]/);
});

test('the calculator: precedence, powers, functions; never eval', () => {
  const calc = (src, vars = {}) => compileFormula(src).evaluate(vars);
  assert.strictEqual(calc('2 + 3 * 4'), 14);
  assert.strictEqual(calc('2 ^ 3 ^ 2'), 512);
  assert.strictEqual(calc('2 ** 3'), 8);
  assert.strictEqual(calc('-x ^ 2', { x: 3 }), -9);
  assert.strictEqual(calc('sqrt(16) + abs(-2) + round(2,5)'), 9, 'a decimal comma: 2,5 rounds to 3');
  assert.ok(Math.abs(calc('sin(pi / 2)') - 1) < 1e-12);
  assert.deepStrictEqual(compileFormula('a * b + a').names, ['a', 'b']);
  for (const bad of ['process.exit()', 'x; y', 'require("fs")', '2 +', 'foo(2)']) {
    assert.throws(() => compileFormula(bad).evaluate({ x: 1, y: 1, process: 1, require: 1 }), bad);
  }
});

test('examPath: only .md files directly in exams/', () => {
  assert.deepStrictEqual(examPath('/p', 'exams/jan.md'), { rel: 'exams/jan.md', abs: path.join('/p', 'exams', 'jan.md') });
  assert.strictEqual(examPath('/p', 'jan.md').rel, 'exams/jan.md');
  for (const bad of ['exams/../content/a.md', 'exams/sub/a.md', 'content/a.md', 'exams/a.txt', '']) assert.strictEqual(examPath('/p', bad), null, bad);
});
